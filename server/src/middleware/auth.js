const jwt = require('jsonwebtoken');
const { getAuth, clerkClient, verifyToken } = require('@clerk/express');
const prisma = require('../prisma');
const User = require('../models/User');

/**
 * Universal Unified Protect Middleware:
 * Supports BOTH:
 * 1. Standard application JWT tokens (used by custom login, 1st-time temp password, OTP flow)
 * 2. Clerk Bearer tokens (for SSO / Clerk sessions)
 */
const protect = async (req, res, next) => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized to access this route. Token missing.',
    });
  }

  // 1. Try resolving via standard local JWT
  try {
    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET || 'antigravity_jwt_secret_key_student_academic_profiling_2026'
    );

    if (decoded && decoded.id) {
      // Find in Supabase PostgreSQL first
      let user = await prisma.user.findUnique({
        where: { id: String(decoded.id) },
      });

      // Not found in Supabase
      if (!user) {
        return res.status(401).json({
          success: false,
          message: 'The user belonging to this token no longer exists.',
        });
      }

      if (user.status === 'inactive') {
        return res.status(403).json({
          success: false,
          message: 'Your account has been deactivated. Please contact the administrator.',
        });
      }

      req.user = {
        ...user,
        _id: user.id || user._id,
      };
      return next();
    }
  } catch (jwtErr) {
    // Not a standard JWT or expired, try Clerk token verification below
  }

  // 2. Try resolving via Clerk
  try {
    let clerkUserId = null;
    const auth = getAuth(req);
    if (auth && auth.userId) {
      clerkUserId = auth.userId;
    } else {
      try {
        const decoded = await verifyToken(token, {
          secretKey: process.env.CLERK_SECRET_KEY,
        });
        clerkUserId = decoded.sub;
      } catch (_) {}
    }

    if (clerkUserId) {
      let user = await prisma.user.findFirst({
        where: { clerkUserId },
      });

      if (!user) {
        try {
          const clerkUser = await clerkClient.users.getUser(clerkUserId);
          const email = clerkUser.emailAddresses?.[0]?.emailAddress;
          if (email) {
            user = await prisma.user.findUnique({
              where: { email: email.toLowerCase() },
            });
            if (user) {
              user = await prisma.user.update({
                where: { id: user.id },
                data: { clerkUserId },
              });
            }
          }
        } catch (_) {}
      }

      if (user) {
        if (user.status === 'inactive') {
          return res.status(403).json({
            success: false,
            message: 'Your account has been deactivated. Please contact the administrator.',
          });
        }

        req.user = {
          ...user,
          _id: user.id,
        };
        return next();
      }
    }
  } catch (clerkErr) {
    // Both failed
  }

  return res.status(401).json({
    success: false,
    message: 'Invalid or expired session token.',
  });
};

/**
 * Restrict to specified roles
 */
const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `User role '${req.user ? req.user.role : 'guest'}' is not authorized to access this route.`,
      });
    }
    next();
  };
};

module.exports = { protect, authorize };
