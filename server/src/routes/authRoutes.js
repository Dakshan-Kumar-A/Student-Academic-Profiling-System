const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const prisma = require('../prisma');
const User = require('../models/User');
const { generateTempPassword, sendTempPasswordEmail } = require('../utils/mailer');
const { logSystemEvent } = require('../utils/logger');
const { protect } = require('../middleware/auth');

// Generate JWT token
const generateToken = (user, mustChangePassword = false) => {
  return jwt.sign(
    {
      id: user.id || user._id,
      role: user.role,
      email: user.email,
      name: user.name,
      department: user.department,
      mustChangePassword,
    },
    process.env.JWT_SECRET || 'antigravity_jwt_secret_key_student_academic_profiling_2026',
    { expiresIn: process.env.JWT_EXPIRE || '24h' }
  );
};

// @route   POST /api/auth/login
// @desc    Authenticate user & get token (Querying Supabase PostgreSQL via Prisma)
router.post('/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({
      success: false,
      message: 'Please provide both email and password.',
    });
  }

  try {
    const normalizedEmail = email.toLowerCase().trim();

    // 1. Query Supabase PostgreSQL
    let user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (!user) {
      await logSystemEvent({
        level: 'warn',
        isError: true,
        module: 'auth',
        action: 'LOGIN_FAILED_USER_NOT_FOUND',
        message: `Login failed: user not found with email '${normalizedEmail}'`,
        req,
        details: { attemptedEmail: normalizedEmail },
      });

      return res.status(404).json({
        success: false,
        errorType: 'USER_NOT_FOUND',
        message: 'User does not exist',
      });
    }

    if (user.status === 'inactive') {
      return res.status(403).json({
        success: false,
        errorType: 'ACCOUNT_DEACTIVATED',
        message: 'Your account is currently deactivated. Please contact the administrator.',
      });
    }

    // Check normal password hash
    let passwordMatches = false;
    if (user.password) {
      passwordMatches = await bcrypt.compare(password, user.password);
    }

    let usedTempPassword = false;

    // Check temporary password (single-use OTP / 24-hr temp password)
    const tempPass = typeof user.tempPassword === 'object' ? user.tempPassword : {};
    if (!passwordMatches && tempPass && tempPass.codeHash) {
      if (!tempPass.isUsed && new Date() <= new Date(tempPass.expiresAt)) {
        const isTempMatch = await bcrypt.compare(password, tempPass.codeHash);
        if (isTempMatch) {
          passwordMatches = true;
          usedTempPassword = true;
        }
      }
    }

    if (!passwordMatches) {
      await logSystemEvent({
        level: 'warn',
        isError: true,
        module: 'auth',
        action: 'LOGIN_FAILED_WRONG_PASSWORD',
        message: `Login failed: incorrect password for user '${user.email}'`,
        performedBy: { userId: user.id, name: user.name, email: user.email, role: user.role },
        req,
      });

      return res.status(401).json({
        success: false,
        errorType: 'INCORRECT_PASSWORD',
        message: 'Incorrect password',
      });
    }

    // OTP required only for:
    // 1. First-time login
    // 2. Used temporary password / reset password
    const requirePasswordChange = user.mustChangePassword || usedTempPassword;

    await prisma.user.update({
      where: { id: user.id },
      data: { lastLogin: new Date() },
    });

    await logSystemEvent({
      level: 'info',
      module: 'auth',
      action: 'LOGIN_SUCCESS',
      message: `User '${user.name}' (${user.email}) logged in successfully as [${user.role}]`,
      performedBy: { userId: user.id, name: user.name, email: user.email, role: user.role },
      req,
      details: { usedTempPassword, requirePasswordChange },
    });

    const token = generateToken(user, requirePasswordChange);

    return res.status(200).json({
      success: true,
      token,
      user: {
        _id: user.id,
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        department: user.department,
        mustChangePassword: requirePasswordChange,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Server error during authentication.',
      error: error.message,
    });
  }
});

// @route   POST /api/auth/forgot-password
// @desc    Generate single-use 24-hr temp password & send email via Ethereal / SMTP
router.post('/forgot-password', async (req, res) => {
  const { email } = req.body;

  if (!email) {
    return res.status(400).json({ success: false, message: 'Please enter your registered email address.' });
  }

  try {
    const normalizedEmail = email.toLowerCase().trim();
    const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });

    if (!user) {
      return res.status(404).json({
        success: false,
        errorType: 'USER_NOT_FOUND',
        message: 'User does not exist with this email address.',
      });
    }

    // Generate 6-8 char temporary password
    const tempPassword = generateTempPassword();
    const codeHash = await bcrypt.hash(tempPassword, 10);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

    await prisma.user.update({
      where: { id: user.id },
      data: {
        mustChangePassword: true,
        tempPassword: {
          codeHash,
          createdAt: new Date().toISOString(),
          expiresAt: expiresAt.toISOString(),
          isUsed: false,
          purpose: 'forgot_password',
        },
      },
    });

    // Send email via Ethereal / SMTP
    const mailResult = await sendTempPasswordEmail({
      toEmail: user.email,
      recipientName: user.name,
      tempPassword,
      purpose: 'forgot_password',
    });

    return res.status(200).json({
      success: true,
      message: 'Temporary password sent to your email. Valid for 24 hours (single use only).',
      previewUrl: mailResult?.previewUrl || null,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to process password reset request.',
      error: error.message,
    });
  }
});

// @route   POST /api/auth/set-first-password
// @desc    Set new permanent password (for 1st time login or after reset)
router.post('/set-first-password', protect, async (req, res) => {
  const { newPassword } = req.body;

  if (!newPassword || newPassword.length < 6) {
    return res.status(400).json({
      success: false,
      message: 'New password must be at least 6 characters long.',
    });
  }

  try {
    const userId = req.user.id || String(req.user._id);
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);

    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        password: hashedPassword,
        mustChangePassword: false,
        tempPassword: {
          isUsed: true,
          codeHash: null,
        },
      },
    });

    const token = generateToken(updated, false);

    return res.status(200).json({
      success: true,
      message: 'Permanent password created successfully.',
      token,
      user: {
        _id: updated.id,
        id: updated.id,
        name: updated.name,
        email: updated.email,
        role: updated.role,
        department: updated.department,
        mustChangePassword: false,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to set password.',
      error: error.message,
    });
  }
});

// @route   GET /api/auth/me
// @desc    Get current user profile
router.get('/me', protect, async (req, res) => {
  try {
    const userId = req.user.id || String(req.user._id);
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        profile: true,
        mentor: {
          select: { id: true, name: true, email: true, department: true },
        },
      },
    });

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    return res.status(200).json({
      success: true,
      user: {
        _id: user.id,
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        department: user.department,
        rollNumber: user.rollNumber,
        status: user.status,
        mentor: user.mentor,
        profile: user.profile,
        mustChangePassword: user.mustChangePassword,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   PUT /api/auth/profile
// @desc    Update profile details
router.put('/profile', protect, async (req, res) => {
  try {
    const userId = req.user.id || String(req.user._id);
    const { name, department, rollNumber } = req.body;

    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        ...(name ? { name: name.trim() } : {}),
        ...(department ? { department: department.trim() } : {}),
        ...(rollNumber ? { rollNumber: rollNumber.trim() } : {}),
      },
    });

    return res.status(200).json({
      success: true,
      message: 'Profile updated successfully.',
      user: {
        _id: updated.id,
        id: updated.id,
        name: updated.name,
        email: updated.email,
        role: updated.role,
        department: updated.department,
        rollNumber: updated.rollNumber,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
