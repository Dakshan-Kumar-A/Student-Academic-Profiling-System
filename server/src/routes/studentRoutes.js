const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { StudentProfile, DepartmentDrive, PlacementUnwillingness, PlacementOfferLetterForm, PlacementPolicy, CommunicationMessage, User } = require('../models');
const { protect, authorize } = require('../middleware/auth');
const { logSystemEvent } = require('../utils/logger');
const { createNotification } = require('../services/notificationService');
const { getCanonicalDepartment, getDepartmentAliases } = require('../utils/departments');

// Configure disk storage for student resumes
const resumeStorageDir = path.join(__dirname, '../../uploads/resumes');
if (!fs.existsSync(resumeStorageDir)) {
  fs.mkdirSync(resumeStorageDir, { recursive: true });
}

const resumeStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, resumeStorageDir);
  },
  filename: (req, file, cb) => {
    const studentRoll = (req.user.rollNumber || req.user._id).toString().replace(/[^a-zA-Z0-9_-]/g, '_');
    const uniqueSuffix = Date.now();
    cb(null, `Resume_${studentRoll}_${uniqueSuffix}.pdf`);
  },
});

const uploadResume = multer({
  storage: resumeStorage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf')) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF format resumes (.pdf) are allowed!'), false);
    }
  },
});

// All endpoints in this router are for logged-in students (or admin)
router.use(protect);
router.use(authorize('student', 'admin'));

// Helper: Get or initialize student profile for current user
const getOrCreateProfile = async (user) => {
  let profile = await StudentProfile.findOne({ userId: user._id });
  if (!profile) {
    profile = new StudentProfile({
      userId: user._id,
      rollNumber: user.rollNumber || (user.email ? user.email.split('@')[0].toUpperCase() : 'PENDING'),
      registerNumber: user.rollNumber || '',
      name: user.name || 'Student',
      email: user.email,
      department: user.department || 'CSE',
      section: user.section || 'A',
      currentCGPA: 0,
      standingArrearsCount: 0,
      historyArrearsCount: 0,
      careerGoal: 'Undecided',
    });
    await profile.save();
  }
  return profile;
};

// ============================================================================
// 1. STUDENT PROFILE MANAGEMENT
// ============================================================================
router.get('/profile', async (req, res) => {
  try {
    const profile = await getOrCreateProfile(req.user);
    const [populated, activeForm] = await Promise.all([
      StudentProfile.findById(profile._id)
        .populate('mentorId', 'name email designation department'),
      PlacementUnwillingness.findOne({ isActive: true }).lean(),
    ]);

    const profileData = populated ? populated.toObject() : {};
    const primaryGoal = typeof profileData.careerGoal === 'object'
      ? (profileData.careerGoal?.primaryGoal || 'Undecided')
      : (profileData.careerGoal || 'Undecided');
    profileData.careerGoal = primaryGoal;

    // Also check unwillingness status to inform UI if careerGoal is locked
    let unwillingnessStatus = null;
    if (activeForm && activeForm.submissions) {
      const sub = activeForm.submissions.find(s =>
        (s.rollNumber && s.rollNumber.trim().toUpperCase() === (profile.rollNumber || '').trim().toUpperCase()) ||
        String(s.studentId) === String(req.user._id)
      );
      if (sub) {
        unwillingnessStatus = {
          submitted: true,
          isLocked: sub.isLocked,
          allowPlacementSwitch: sub.allowPlacementSwitch,
          careerGoalChoice: sub.careerGoalChoice,
          submittedAt: sub.submittedAt,
        };
      }
    }

    return res.status(200).json({
      success: true,
      profile: profileData,
      unwillingnessStatus,
    });
  } catch (error) {
    console.error('Error fetching student profile:', error);
    return res.status(500).json({ success: false, message: 'Failed to retrieve profile', error: error.message });
  }
});

router.put('/profile', async (req, res) => {
  try {
    const profile = await getOrCreateProfile(req.user);
    const updates = req.body;

    const currentPrimaryGoal = typeof profile.careerGoal === 'object'
      ? (profile.careerGoal?.primaryGoal || 'Undecided')
      : (profile.careerGoal || 'Undecided');
    const incomingGoalStr = updates.careerGoal !== undefined
      ? (typeof updates.careerGoal === 'object' ? (updates.careerGoal?.primaryGoal || 'Undecided') : updates.careerGoal)
      : undefined;

    // Check Unwillingness Lock: If student submitted unwillingness form, locked, and not permitted switch
    if (incomingGoalStr && incomingGoalStr.toLowerCase() === 'placement' && currentPrimaryGoal.toLowerCase() !== 'placement') {
      const activeForm = await PlacementUnwillingness.findOne({ isActive: true }).lean();
      if (activeForm && activeForm.submissions) {
        const sub = activeForm.submissions.find(s =>
          (s.rollNumber && s.rollNumber.trim().toUpperCase() === (profile.rollNumber || '').trim().toUpperCase()) ||
          String(s.studentId) === String(req.user._id)
        );
        if (sub && sub.isLocked && !sub.allowPlacementSwitch) {
          return res.status(403).json({
            success: false,
            message: 'You have submitted a formal Placement Unwillingness form. You cannot switch back to Placement without explicit permission from the Placement Officer.',
          });
        }
      }
    }

    // Apply canonical direct fields
    const directKeys = [
      'name', 'registerNumber', 'personalEmail', 'residentialAddress',
      'studentCategory', 'hostelName', 'gender',
      'semesters', 'currentCGPA', 'arrears', 'technicalSkills',
      'certifications', 'projects', 'selfEvaluation', 'resumeUrl', 'resume',
    ];
    directKeys.forEach((key) => {
      if (updates[key] !== undefined) {
        profile[key] = updates[key];
      }
    });

    // Map UI field names to canonical PostgreSQL columns
    if (updates.contactNumber !== undefined || updates.mobileNumber !== undefined) {
      profile.mobileNumber = updates.mobileNumber !== undefined ? updates.mobileNumber : updates.contactNumber;
    }
    if (updates.dateOfBirth !== undefined || updates.dob !== undefined) {
      profile.dob = updates.dob !== undefined ? updates.dob : updates.dateOfBirth;
    }
    if (updates.distanceToCollege !== undefined || updates.distanceFromCollege !== undefined) {
      profile.distanceFromCollege = Number(updates.distanceFromCollege !== undefined ? updates.distanceFromCollege : updates.distanceToCollege) || 0;
    }

    // Map parent & family details into canonical `parentDetails` JSONB
    const existingPD = (profile.parentDetails && typeof profile.parentDetails === 'object') ? { ...profile.parentDetails } : {};
    if (updates.parentDetails && typeof updates.parentDetails === 'object') {
      Object.assign(existingPD, updates.parentDetails);
    }
    if (updates.fatherDetails && typeof updates.fatherDetails === 'object') {
      existingPD.fatherName = updates.fatherDetails.name ?? existingPD.fatherName ?? '';
      existingPD.fatherOccupation = updates.fatherDetails.occupation ?? existingPD.fatherOccupation ?? '';
      existingPD.fatherContact = updates.fatherDetails.contactNumber ?? existingPD.fatherContact ?? '';
    }
    if (updates.motherDetails && typeof updates.motherDetails === 'object') {
      existingPD.motherName = updates.motherDetails.name ?? existingPD.motherName ?? '';
      existingPD.motherOccupation = updates.motherDetails.occupation ?? existingPD.motherOccupation ?? '';
      existingPD.motherContact = updates.motherDetails.contactNumber ?? existingPD.motherContact ?? '';
    }
    if (updates.emergencyContactNumber !== undefined) existingPD.emergencyContact = updates.emergencyContactNumber;
    if (updates.firstGenGraduate !== undefined) existingPD.firstGenerationGraduate = updates.firstGenGraduate;
    if (updates.scholarshipAvailed !== undefined) existingPD.scholarshipReceived = updates.scholarshipAvailed;
    if (updates.mentorshipGuidanceRequired !== undefined) existingPD.financialGuidanceRequired = updates.mentorshipGuidanceRequired;
    profile.parentDetails = existingPD;

    // Map technical & portfolio details into canonical `technicalProfile` & `skills`
    const existingTP = (profile.technicalProfile && typeof profile.technicalProfile === 'object') ? { ...profile.technicalProfile } : {};
    if (updates.technicalProfile && typeof updates.technicalProfile === 'object') {
      Object.assign(existingTP, updates.technicalProfile);
    }
    if (updates.domainInterest !== undefined) existingTP.domainInterest = updates.domainInterest;
    if (updates.languages !== undefined) existingTP.languages = updates.languages;
    if (updates.technicalSkills !== undefined) {
      profile.skills = updates.technicalSkills;
      existingTP.programmingLanguages = updates.technicalSkills;
    }
    if (updates.projects !== undefined) existingTP.projects = updates.projects;
    if (updates.certifications !== undefined) existingTP.certifications = updates.certifications;
    if (updates.hackathons !== undefined) existingTP.hackathons = updates.hackathons;
    if (updates.internshipExperience !== undefined) existingTP.internshipExperience = updates.internshipExperience;
    if (updates.communicationSkillLevel !== undefined) existingTP.communicationSkillLevel = updates.communicationSkillLevel;
    if (updates.aptitudeSkillLevel !== undefined) existingTP.aptitudeSkillLevel = updates.aptitudeSkillLevel;

    const links = (existingTP.profileLinks && typeof existingTP.profileLinks === 'object') ? { ...existingTP.profileLinks } : {};
    if (updates.githubProfile !== undefined) links.github = updates.githubProfile;
    if (updates.linkedinProfile !== undefined) links.linkedin = updates.linkedinProfile;
    if (updates.hackerrankProfile !== undefined) links.hackerrank = updates.hackerrankProfile;
    if (updates.hackerearthProfile !== undefined) links.hackerearth = updates.hackerearthProfile;
    existingTP.profileLinks = links;
    profile.technicalProfile = existingTP;

    // Dynamic career goal updates and cleanup across all ends
    const existingCG = (profile.careerGoal && typeof profile.careerGoal === 'object') ? { ...profile.careerGoal } : { primaryGoal: currentPrimaryGoal };
    const existingCP = (profile.careerPreferences && typeof profile.careerPreferences === 'object') ? { ...profile.careerPreferences } : {};

    if (incomingGoalStr !== undefined) {
      existingCG.primaryGoal = incomingGoalStr;
      const goalLower = incomingGoalStr.toLowerCase();
      if (goalLower !== 'placement') {
        // Not choosing placement -> clear placement status across all institutional records
        profile.placedCompany = '';
        profile.placedPackageLPA = 0;
        profile.placedRole = '';
        profile.placementMode = '';
        profile.placementStatus = {
          isPlaced: false,
          placementType: 'None',
          companyName: '',
          packageCTC: 0,
          jobRole: '',
        };
      }
      if (!goalLower.includes('higher')) {
        existingCG.higherStudies = {};
        existingCP.higherStudiesDetails = {};
      } else if (updates.higherStudiesDetails) {
        existingCG.higherStudies = updates.higherStudiesDetails;
        existingCP.higherStudiesDetails = updates.higherStudiesDetails;
      }

      if (!goalLower.includes('entrepreneur')) {
        existingCG.entrepreneurship = {};
        existingCP.entrepreneurshipDetails = {};
      } else if (updates.entrepreneurshipDetails) {
        existingCG.entrepreneurship = updates.entrepreneurshipDetails;
        existingCP.entrepreneurshipDetails = updates.entrepreneurshipDetails;
      }
    } else {
      if (updates.higherStudiesDetails) {
        existingCG.higherStudies = updates.higherStudiesDetails;
        existingCP.higherStudiesDetails = updates.higherStudiesDetails;
      }
      if (updates.entrepreneurshipDetails) {
        existingCG.entrepreneurship = updates.entrepreneurshipDetails;
        existingCP.entrepreneurshipDetails = updates.entrepreneurshipDetails;
      }
    }

    profile.careerGoal = existingCG;
    profile.careerPreferences = existingCP;

    await profile.save();

    if (updates.name && updates.name.trim() && updates.name.trim() !== req.user.name) {
      await User.findByIdAndUpdate(req.user._id, { name: updates.name.trim() });
    }

    const updatedObj = profile.toObject();
    updatedObj.careerGoal = existingCG.primaryGoal || 'Undecided';

    return res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      profileCompleteness: profile.profileCompleteness,
      profile: updatedObj,
    });
  } catch (error) {
    console.error('Error updating student profile:', error);
    return res.status(500).json({ success: false, message: 'Failed to update profile', error: error.message });
  }
});

// @route   POST /api/student/resume
// @desc    Upload student resume in PDF format (Max 10MB)
router.post('/resume', uploadResume.single('resume'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Please select a PDF file to upload.' });
    }

    const profile = await getOrCreateProfile(req.user);
    const fileRelativeUrl = `/uploads/resumes/${req.file.filename}`;

    profile.resume = {
      url: fileRelativeUrl,
      originalName: req.file.originalname,
      uploadedAt: new Date(),
    };
    profile.resumeUrl = fileRelativeUrl;

    await profile.save();

    return res.status(200).json({
      success: true,
      message: 'Resume PDF uploaded successfully!',
      resumeUrl: fileRelativeUrl,
      resume: profile.resume,
      profile,
    });
  } catch (error) {
    console.error('Error uploading resume:', error);
    return res.status(500).json({ success: false, message: error.message || 'Failed to upload resume' });
  }
});

// @route   GET /api/student/resume/view
// @desc    View currently logged-in student's resume as inline PDF
router.get('/resume/view', async (req, res) => {
  try {
    const profile = await getOrCreateProfile(req.user);
    const resumePath = profile.resumeUrl || profile.resume?.url;
    if (!resumePath) {
      return res.status(404).json({ success: false, message: 'No resume uploaded yet.' });
    }

    const absolutePath = path.join(__dirname, '../..', resumePath);
    if (!fs.existsSync(absolutePath)) {
      return res.status(404).json({ success: false, message: 'Resume file not found on server.' });
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${profile.resume?.originalName || 'resume.pdf'}"`);
    return res.sendFile(absolutePath);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   GET /api/student/:id/resume
// @desc    View a specific student's resume
router.get('/:id/resume', async (req, res) => {
  try {
    const profile =
      (await StudentProfile.findById(req.params.id)) ||
      (await StudentProfile.findOne({ userId: req.params.id }));
    if (!profile) {
      return res.status(404).json({ success: false, message: 'Student profile not found.' });
    }

    const resumePath = profile.resumeUrl || profile.resume?.url;
    if (!resumePath) {
      return res.status(404).json({ success: false, message: 'No resume uploaded for this student.' });
    }

    const absolutePath = path.join(__dirname, '../..', resumePath);
    if (!fs.existsSync(absolutePath)) {
      return res.status(404).json({ success: false, message: 'Resume file not found on server.' });
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${profile.resume?.originalName || 'resume.pdf'}"`);
    return res.sendFile(absolutePath);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// ============================================================================
// 2. DRIVES & OPT-IN / OPT-OUT
// Categorized into Department Drives (Off-Campus) and Placement Drives (On-Campus)
// ============================================================================
router.get('/drives', async (req, res) => {
  try {
    const profile = await getOrCreateProfile(req.user);
    const primaryGoal = typeof profile.careerGoal === 'object'
      ? (profile.careerGoal?.primaryGoal || 'Undecided')
      : (profile.careerGoal || 'Undecided');

    const rawDept = profile.department || req.user.department || '';
    const deptAliases = getDepartmentAliases(rawDept);
    const deptAliasesUpper = deptAliases.map((d) => d.toUpperCase());
    const studentCGPA = profile.currentCGPA || 0;
    const standingArrears = profile.standingArrearsCount || 0;
    const historyArrears = profile.historyArrearsCount || 0;

    // Fetch policy and active drives in parallel
    const [policy, allActiveDrives] = await Promise.all([
      PlacementPolicy.findOne({}).lean(),
      DepartmentDrive.find({
        status: { $in: ['Active', 'active', 'Upcoming', 'upcoming'] },
      }).sort({ createdAt: -1 }).lean(),
    ]);

    const userIdStr = String(req.user._id || req.user.id || '');
    const rollKey = (profile.rollNumber || '').trim().toUpperCase();

    // Identify volunteer drives regardless of career goal
    const volunteerDrives = allActiveDrives
      .filter((d) =>
        Array.isArray(d.volunteers) &&
        d.volunteers.some((v) =>
          (v.userId && String(v.userId) === userIdStr) ||
          (v.studentId && String(v.studentId) === userIdStr) ||
          (v.rollNumber && v.rollNumber.trim().toUpperCase() === rollKey)
        )
      )
      .map((d) => ({
        _id: d._id,
        companyName: d.companyName,
        jobLocation: d.jobLocation,
        offerType: d.offerType,
        driveType: d.driveType,
        rounds: d.rounds || [],
        optedInCount: (d.optIns || d.optInStudents || []).filter((o) => o.status === 'Opted-In').length,
      }));

    // Requirement: If career goal is not Placement, drives are NOT visible to this student!
    if (primaryGoal.toLowerCase() !== 'placement') {
      return res.status(200).json({
        success: true,
        careerGoal: primaryGoal,
        drivesHiddenByCareerGoal: true,
        studentCGPA,
        standingArrears,
        historyArrears,
        departmentDrives: [],
        placementDrives: [],
        volunteerDrives,
        policy,
      });
    }

    // Filter drives matching student's dept or college_wide
    const drives = allActiveDrives.filter((d) => {
      if (d.driveScope === 'college_wide' || d.department === 'All Departments' || !d.isDepartmentSpecific) return true;
      if (d.department && deptAliasesUpper.includes(d.department.toUpperCase())) return true;
      const elDepts = (d.eligibleDepartments || d.departmentsEligible || []).map((x) => String(x).toUpperCase());
      return elDepts.some((x) => deptAliasesUpper.includes(x));
    });

    const departmentDrives = [];
    const placementDrives = [];
    const now = new Date();

    drives.forEach((d) => {
      // Check eligibility
      let isEligible = true;
      const reasons = [];

      // CGPA Check
      if (d.minCGPA > 0 && studentCGPA < d.minCGPA) {
        isEligible = false;
        reasons.push(`Minimum CGPA requirement is ${d.minCGPA} (Your CGPA: ${studentCGPA})`);
      }

      // Standing Arrears Check
      if (!d.standingArrearsAllowed && standingArrears > 0) {
        isEligible = false;
        reasons.push(`No standing arrears allowed (You have ${standingArrears})`);
      } else if (d.standingArrearsAllowed && standingArrears > (d.maxStandingArrears || 0)) {
        isEligible = false;
        reasons.push(`Maximum allowed standing arrears is ${d.maxStandingArrears} (You have ${standingArrears})`);
      }

      // History Arrears Check
      if (!d.historyArrearsAllowed && historyArrears > 0) {
        isEligible = false;
        reasons.push(`No history of arrears allowed (You have ${historyArrears})`);
      } else if (d.historyArrearsAllowed && historyArrears > (d.maxHistoryArrears || 0)) {
        isEligible = false;
        reasons.push(`Maximum allowed history arrears is ${d.maxHistoryArrears} (You have ${historyArrears})`);
      }

      // Department Check
      const isCollegeWide = d.driveScope === 'college_wide' || d.department === 'All Departments' || !d.isDepartmentSpecific;
      const eligibleList = (d.eligibleDepartments || d.departmentsEligible || []).map((x) => String(x).trim().toUpperCase());

      if (!isCollegeWide && eligibleList.length > 0) {
        const match = eligibleList.some((dept) => deptAliasesUpper.includes(dept));
        if (!match && (!d.department || !deptAliasesUpper.includes(d.department.toUpperCase()))) {
          isEligible = false;
          reasons.push(`Drive is not open for ${rawDept} department`);
        }
      }

      // Opt-in record for this student
      const optList = d.optIns || d.optInStudents || [];
      const optRecord = optList.find(o =>
        (o.studentId && (String(o.studentId) === String(req.user._id) || String(o.studentId) === String(req.user.id))) ||
        (o.rollNumber && profile.rollNumber && o.rollNumber.trim().toUpperCase() === profile.rollNumber.trim().toUpperCase())
      );

      const hasOptedIn = optRecord && optRecord.status === 'Opted-In';
      const hasOptedOut = optRecord && optRecord.status === 'Opted-Out';
      const isBlockedOrRemoved = optRecord && (optRecord.status === 'Removed' || optRecord.status === 'Blocked');
      const isPastDeadline = d.optInDeadline ? new Date(d.optInDeadline) < now : false;

      // Evaluation record
      const evalList = d.roundEvaluations || [];
      const evalRecord = evalList.find(e =>
        (e.studentId && (String(e.studentId) === String(req.user._id) || String(e.studentId) === String(req.user.id))) ||
        (e.rollNumber && profile.rollNumber && e.rollNumber.trim().toUpperCase() === profile.rollNumber.trim().toUpperCase())
      );

      const isVolunteer = Array.isArray(d.volunteers) && d.volunteers.some((v) =>
        (v.userId && String(v.userId) === userIdStr) ||
        (v.studentId && String(v.studentId) === userIdStr) ||
        (v.rollNumber && v.rollNumber.trim().toUpperCase() === rollKey)
      );

      const driveItem = {
        _id: d._id,
        companyName: d.companyName,
        jobLocation: d.jobLocation,
        companyDescription: d.companyDescription,
        department: d.department,
        driveScope: d.driveScope,
        driveType: d.driveType || (d.driveScope === 'college_wide' ? 'On-Campus' : 'Off-Campus'),
        offerType: d.offerType,
        internshipDurationMonths: d.internshipDurationMonths,
        stipend: d.stipend,
        eligibleDepartments: d.eligibleDepartments,
        minCGPA: d.minCGPA,
        standingArrearsAllowed: d.standingArrearsAllowed,
        maxStandingArrears: d.maxStandingArrears,
        historyArrearsAllowed: d.historyArrearsAllowed,
        maxHistoryArrears: d.maxHistoryArrears,
        optInDeadline: d.optInDeadline,
        maxRoleChoicesAllowed: d.maxRoleChoicesAllowed || 1,
        roles: d.roles || [],
        rounds: d.rounds || [],
        customFormFields: d.customFormFields || [],
        isEligible,
        ineligibilityReasons: reasons,
        hasOptedIn,
        hasOptedOut,
        isBlockedOrRemoved,
        isPastDeadline,
        isVolunteer,
        selectedRoles: optRecord?.selectedRoles || [],
        evaluation: evalRecord ? {
          finalStatus: evalRecord.finalStatus,
          placedRole: evalRecord.placedRole,
          placedCTC: evalRecord.placedCTC,
          rounds: evalRecord.rounds,
        } : null,
      };

      if (d.driveScope === 'college_wide' || d.driveType === 'On-Campus') {
        driveItem.driveType = 'On-Campus';
        placementDrives.push(driveItem);
      } else {
        driveItem.driveType = 'Off-Campus';
        departmentDrives.push(driveItem);
      }
    });

    return res.status(200).json({
      success: true,
      careerGoal: primaryGoal,
      drivesHiddenByCareerGoal: false,
      studentCGPA,
      standingArrears,
      historyArrears,
      departmentDrives,
      placementDrives,
      volunteerDrives,
      policy,
    });
  } catch (error) {
    console.error('Error fetching student drives:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch drives', error: error.message });
  }
});

// Student Opt-In Endpoint
router.post('/drives/:id/opt-in', async (req, res) => {
  try {
    const { id } = req.params;
    const { selectedRoles = [], customFormResponses = {} } = req.body;

    const profile = await getOrCreateProfile(req.user);

    // Career Goal Check (handle both object { primaryGoal } and string safely)
    const primaryGoal = typeof profile.careerGoal === 'object'
      ? (profile.careerGoal?.primaryGoal || 'Undecided')
      : (profile.careerGoal || 'Undecided');

    if (primaryGoal.toLowerCase() !== 'placement') {
      return res.status(400).json({
        success: false,
        message: `Your career goal is set to "${primaryGoal}". Only students with "Placement" career goal can opt-in to campus placement drives.`,
      });
    }

    const drive = await DepartmentDrive.findById(id);
    if (!drive) {
      return res.status(404).json({ success: false, message: 'Drive not found' });
    }

    // Deadline Check
    if (drive.optInDeadline && new Date(drive.optInDeadline) < new Date()) {
      return res.status(400).json({ success: false, message: 'Opt-in deadline for this drive has passed.' });
    }

    // Eligibility validation
    if (drive.minCGPA > 0 && (profile.currentCGPA || 0) < drive.minCGPA) {
      return res.status(400).json({ success: false, message: `Minimum CGPA required is ${drive.minCGPA}. Your CGPA is ${profile.currentCGPA || 0}.` });
    }
    if (!drive.standingArrearsAllowed && (profile.standingArrearsCount || 0) > 0) {
      return res.status(400).json({ success: false, message: 'No standing arrears allowed for this drive.' });
    }
    if (drive.standingArrearsAllowed && (profile.standingArrearsCount || 0) > (drive.maxStandingArrears || 0)) {
      return res.status(400).json({ success: false, message: `Exceeds max standing arrears allowed (${drive.maxStandingArrears}).` });
    }
    if (!drive.historyArrearsAllowed && (profile.historyArrearsCount || 0) > 0) {
      return res.status(400).json({ success: false, message: 'No history of arrears allowed for this drive.' });
    }
    if (drive.historyArrearsAllowed && (profile.historyArrearsCount || 0) > (drive.maxHistoryArrears || 0)) {
      return res.status(400).json({ success: false, message: `Exceeds max history arrears allowed (${drive.maxHistoryArrears}).` });
    }

    // Role choices validation
    const maxRoles = drive.maxRoleChoicesAllowed || 1;
    if (selectedRoles.length > maxRoles) {
      return res.status(400).json({ success: false, message: `You can select at most ${maxRoles} role(s).` });
    }

    // Check post-placement policy for college_wide / On-Campus drives
    if (drive.driveScope === 'college_wide' || drive.driveType === 'On-Campus') {
      const policy = await PlacementPolicy.findOne({}).lean();
      const maxAllowedOffers = policy?.maxOffersAllowed || policy?.maxOffersPerStudent;
      if (policy && policy.isConfigured && maxAllowedOffers) {
        const studentOffers = Array.isArray(profile.placementOffers) ? profile.placementOffers : [];
        if (studentOffers.length >= maxAllowedOffers) {
          const dreamMin = policy.dreamTierThresholdLpa || policy.dreamCompanyMinCTC || 10;
          const isDreamEligible = (policy.allowDreamUpgrade || policy.allowDreamOffersAfterPlacement) &&
            (drive.roles || []).some(r => {
              const match = String(r.ctc || '').match(/[0-9]+(\.[0-9]+)?/);
              const num = match ? parseFloat(match[0]) : 0;
              return num >= dreamMin;
            });

          if (!isDreamEligible) {
            return res.status(400).json({
              success: false,
              message: `You have already secured ${studentOffers.length} placement offer(s). Institution policy restricts further applications unless the offer is a Dream Category (min CTC ₹${dreamMin} LPA).`,
            });
          }
        }
      }
    }

    if (!Array.isArray(drive.optIns)) {
      drive.optIns = Array.isArray(drive.optInStudents) ? drive.optInStudents : [];
    }
    if (!Array.isArray(drive.roundEvaluations)) {
      drive.roundEvaluations = [];
    }

    // Check existing opt-in record
    const existingIndex = drive.optIns.findIndex(o =>
      (o.studentId && (String(o.studentId) === String(req.user._id) || String(o.studentId) === String(req.user.id))) ||
      (o.rollNumber && profile.rollNumber && o.rollNumber.trim().toUpperCase() === profile.rollNumber.trim().toUpperCase())
    );

    const recordData = {
      studentId: req.user._id || req.user.id,
      rollNumber: profile.rollNumber,
      studentName: profile.name,
      email: profile.email,
      department: profile.department,
      section: profile.section,
      currentCGPA: profile.currentCGPA || 0,
      standingArrearsCount: profile.standingArrearsCount || 0,
      historyArrearsCount: profile.historyArrearsCount || 0,
      clearedArrearsCount: profile.clearedArrearsCount || 0,
      selectedRoles,
      customFormResponses,
      status: 'Opted-In',
      optedAt: new Date(),
    };

    if (existingIndex > -1) {
      const existingStatus = drive.optIns[existingIndex].status;
      if (existingStatus === 'Blocked' || existingStatus === 'Removed') {
        return res.status(403).json({
          success: false,
          message: `Your participation in this drive is currently marked as ${existingStatus}. Please contact the placement cell.`,
        });
      }
      drive.optIns[existingIndex] = recordData;
    } else {
      drive.optIns.push(recordData);
    }
    drive.optInStudents = drive.optIns;

    // Initialize roundEvaluation entry if not present
    const evalIndex = drive.roundEvaluations.findIndex(e =>
      (e.studentId && (String(e.studentId) === String(req.user._id) || String(e.studentId) === String(req.user.id))) ||
      (e.rollNumber && profile.rollNumber && e.rollNumber.trim().toUpperCase() === profile.rollNumber.trim().toUpperCase())
    );

    if (evalIndex === -1) {
      const initialRounds = (drive.rounds || []).map(r => ({
        roundNumber: r.roundNumber,
        roundName: r.roundName,
        status: 'Failed', // Standard initial state until updated
        remarks: 'Registered',
        updatedAt: new Date(),
      }));

      drive.roundEvaluations.push({
        studentId: req.user._id || req.user.id,
        rollNumber: profile.rollNumber,
        studentName: profile.name,
        department: profile.department,
        rounds: initialRounds,
        finalStatus: 'In Progress',
        placedRole: '',
        placedCTC: '',
      });
    }

    await drive.save();

    await createNotification({
      recipient: req.user._id,
      title: 'Opt-in Successful',
      message: `You have successfully opted-in for ${drive.companyName} recruitment drive.`,
      type: 'drive',
      metadata: { driveId: drive._id },
    });

    return res.status(200).json({
      success: true,
      message: `Successfully opted-in for ${drive.companyName}!`,
      status: 'Opted-In',
    });
  } catch (error) {
    console.error('Error during student opt-in:', error);
    return res.status(500).json({ success: false, message: 'Failed to process opt-in', error: error.message });
  }
});

// Student Opt-Out Endpoint
router.post('/drives/:id/opt-out', async (req, res) => {
  try {
    const { id } = req.params;
    const profile = await getOrCreateProfile(req.user);

    const drive = await DepartmentDrive.findById(id);
    if (!drive) {
      return res.status(404).json({ success: false, message: 'Drive not found' });
    }

    if (!Array.isArray(drive.optIns)) {
      drive.optIns = Array.isArray(drive.optInStudents) ? drive.optInStudents : [];
    }
    if (!Array.isArray(drive.roundEvaluations)) {
      drive.roundEvaluations = [];
    }

    const optIndex = drive.optIns.findIndex(o =>
      (o.studentId && (String(o.studentId) === String(req.user._id) || String(o.studentId) === String(req.user.id))) ||
      (o.rollNumber && profile.rollNumber && o.rollNumber.trim().toUpperCase() === profile.rollNumber.trim().toUpperCase())
    );

    if (optIndex === -1) {
      return res.status(400).json({ success: false, message: 'You have not registered for this drive.' });
    }

    drive.optIns[optIndex].status = 'Opted-Out';
    drive.optInStudents = drive.optIns;

    // Mark evaluation as Not Placed
    const evalIndex = drive.roundEvaluations.findIndex(e =>
      (e.studentId && (String(e.studentId) === String(req.user._id) || String(e.studentId) === String(req.user.id))) ||
      (e.rollNumber && profile.rollNumber && e.rollNumber.trim().toUpperCase() === profile.rollNumber.trim().toUpperCase())
    );
    if (evalIndex > -1) {
      drive.roundEvaluations[evalIndex].finalStatus = 'Not Placed';
    }

    await drive.save();

    return res.status(200).json({
      success: true,
      message: `Successfully opted-out of ${drive.companyName}.`,
      status: 'Opted-Out',
    });
  } catch (error) {
    console.error('Error during student opt-out:', error);
    return res.status(500).json({ success: false, message: 'Failed to opt out', error: error.message });
  }
});

// ============================================================================
// 3. PLACEMENT UNWILLINGNESS FORM (FOR HIGHER STUDIES & ENTREPRENEURSHIP)
// ============================================================================
router.get('/unwillingness', async (req, res) => {
  try {
    const profile = await getOrCreateProfile(req.user);
    const form = await PlacementUnwillingness.findOne({ isActive: true }).lean();

    if (!form) {
      return res.status(200).json({
        success: true,
        hasActiveForm: false,
        message: 'No active unwillingness form posted at this time.',
      });
    }

    // Check if this student already submitted
    const rollKey = (profile.rollNumber || '').trim().toUpperCase();
    const sub = (form.submissions || []).find(s =>
      String(s.studentId) === String(req.user._id) ||
      (s.rollNumber && s.rollNumber.trim().toUpperCase() === rollKey)
    );

    return res.status(200).json({
      success: true,
      hasActiveForm: true,
      form: {
        _id: form._id,
        title: form.title,
        instructions: form.instructions,
        sampleDocumentUrl: form.sampleDocumentUrl,
        deadline: form.deadline,
        customFields: form.customFields || [],
      },
      submission: sub || null,
      careerGoal: profile.careerGoal,
    });
  } catch (error) {
    console.error('Error fetching unwillingness form:', error);
    return res.status(500).json({ success: false, message: 'Failed to retrieve form', error: error.message });
  }
});

router.post('/unwillingness', async (req, res) => {
  try {
    const {
      careerGoalChoice,
      higherStudiesDetails = {},
      entrepreneurshipDetails = {},
      reasonForUnwillingness,
      signedFormAttachment = '',
      parentAcknowledgmentAttached = true,
      customResponses = {},
    } = req.body;

    const profile = await getOrCreateProfile(req.user);

    if (!careerGoalChoice || !['Higher Studies', 'Entrepreneurship'].includes(careerGoalChoice)) {
      return res.status(400).json({ success: false, message: 'Valid careerGoalChoice (Higher Studies or Entrepreneurship) is required.' });
    }

    if (!reasonForUnwillingness || !reasonForUnwillingness.trim()) {
      return res.status(400).json({ success: false, message: 'Reason for placement unwillingness is required.' });
    }

    const form = await PlacementUnwillingness.findOne({ isActive: true });
    if (!form) {
      return res.status(404).json({ success: false, message: 'No active unwillingness form found.' });
    }

    const rollKey = (profile.rollNumber || '').trim().toUpperCase();
    const existingIndex = (form.submissions || []).findIndex(s =>
      String(s.studentId) === String(req.user._id) ||
      (s.rollNumber && s.rollNumber.trim().toUpperCase() === rollKey)
    );

    const submissionData = {
      _id: `UNW_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      studentId: req.user._id,
      rollNumber: profile.rollNumber,
      name: profile.name,
      email: profile.email,
      department: profile.department,
      careerGoalChoice,
      higherStudiesDetails,
      entrepreneurshipDetails,
      reasonForUnwillingness,
      signedFormAttachment,
      parentAcknowledgmentAttached,
      customResponses,
      isLocked: true, // Cannot switch back without permission
      allowPlacementSwitch: false,
      submittedAt: new Date(),
    };

    if (existingIndex > -1) {
      // Check if existing is locked
      if (form.submissions[existingIndex].isLocked && !form.submissions[existingIndex].allowPlacementSwitch) {
        return res.status(403).json({
          success: false,
          message: 'Your placement unwillingness form has already been submitted and is locked. Contact the Placement Officer to request changes.',
        });
      }
      form.submissions[existingIndex] = submissionData;
    } else {
      form.submissions.push(submissionData);
    }

    await form.save();

    // Update Student Profile career goal and path details
    if (!profile.careerGoal || typeof profile.careerGoal !== 'object') {
      profile.careerGoal = { primaryGoal: careerGoalChoice };
    } else {
      profile.careerGoal.primaryGoal = careerGoalChoice;
    }
    if (careerGoalChoice === 'Higher Studies') {
      profile.higherStudiesDetails = {
        ...profile.higherStudiesDetails,
        ...higherStudiesDetails,
      };
    } else if (careerGoalChoice === 'Entrepreneurship') {
      profile.entrepreneurshipDetails = {
        ...profile.entrepreneurshipDetails,
        ...entrepreneurshipDetails,
      };
    }
    // Nil out placement data
    profile.isPlaced = 'No';
    profile.placedCompany = '';
    profile.salaryPackage = 0;
    await profile.save();

    await createNotification({
      recipient: req.user._id,
      title: 'Unwillingness Form Submitted',
      message: `Your undertaking for ${careerGoalChoice} has been recorded. Campus placement drives are now bypassed.`,
      type: 'system',
    });

    return res.status(200).json({
      success: true,
      message: 'Placement Unwillingness Undertaking submitted successfully and registered in institutional records.',
      submission: submissionData,
    });
  } catch (error) {
    console.error('Error submitting unwillingness form:', error);
    return res.status(500).json({ success: false, message: 'Failed to submit unwillingness form', error: error.message });
  }
});

// ============================================================================
// 3B. PLACEMENT & INTERNSHIP OFFER LETTER SUBMISSION (STUDENT END)
// ============================================================================
router.get('/offer-letter', async (req, res) => {
  try {
    const profile = await getOrCreateProfile(req.user);
    const primaryGoal = typeof profile.careerGoal === 'object'
      ? (profile.careerGoal?.primaryGoal || 'Undecided')
      : (profile.careerGoal || 'Undecided');

    if (primaryGoal.toLowerCase() !== 'placement') {
      return res.status(200).json({
        success: true,
        blockedByCareerGoal: true,
        hasActiveForm: false,
        submissions: [],
      });
    }

    const form = await PlacementOfferLetterForm.findOne({ isActive: true }).lean();
    if (!form) {
      return res.status(200).json({
        success: true,
        hasActiveForm: false,
        message: 'No active offer letter submission form posted at this time.',
      });
    }

    const rollKey = (profile.rollNumber || '').trim().toUpperCase();
    const userIdStr = String(req.user._id || req.user.id || '');
    const submissions = (form.submissions || []).filter((s) =>
      (s.studentId && String(s.studentId) === userIdStr) ||
      (s.rollNumber && s.rollNumber.trim().toUpperCase() === rollKey)
    );

    const latestSub = submissions[submissions.length - 1] || null;

    // Check if officer marked student as Placed and requested offer letter upload
    let pendingPlacementOfferPrompt = null;
    if (profile.placementStatus?.isPlaced) {
      const hasSubmittedForCompany = submissions.some(
        (s) => (s.companyName || '').toLowerCase() === (profile.placementStatus.companyName || '').toLowerCase() &&
               s.status !== 'Awaiting Student Submission' && s.offerLetterUrl
      );
      if (profile.placementStatus.awaitingOfferLetter || !hasSubmittedForCompany) {
        pendingPlacementOfferPrompt = {
          companyName: profile.placementStatus.companyName || profile.placedCompany || '',
          role: profile.placementStatus.jobRole || profile.placedRole || '',
          ctcOrStipend: profile.placementStatus.packageCTC ? `${profile.placementStatus.packageCTC} LPA` : '',
          offerType: profile.placementStatus.offerType || 'Job Offer',
          placementType: profile.placementStatus.placementType || 'On-Campus',
        };
      }
    }

    return res.status(200).json({
      success: true,
      hasActiveForm: true,
      form: {
        _id: form._id,
        title: form.title,
        instructions: form.instructions,
        sampleDocumentUrl: form.sampleDocumentUrl,
        deadline: form.deadline,
        customFields: form.customFields || [],
      },
      submissions,
      submission: latestSub,
      latestSubmission: latestSub,
      profilePlacedStatus: profile.placementStatus || null,
      pendingPlacementOfferPrompt,
    });
  } catch (error) {
    console.error('Error fetching student offer letter form:', error);
    return res.status(500).json({ success: false, message: 'Failed to retrieve offer letter form', error: error.message });
  }
});

router.post('/offer-letter', async (req, res) => {
  try {
    const {
      offerType = 'Job Offer',
      companyName,
      jobRole,
      role,
      packageCTC = '',
      ctcOrStipend = '',
      stipend = '',
      placementType = 'On-Campus',
      internshipDuration = '',
      durationMonths = '',
      internshipStartDate = '',
      joiningDate = '',
      offerLetterUrl = '',
      remarks = '',
      customResponses = {},
      customFieldResponses = {},
    } = req.body;

    const finalRole = (jobRole || role || '').trim();
    const finalComp = (companyName || '').trim();
    const finalPkg = String(packageCTC || ctcOrStipend || '').trim();
    const finalDuration = String(durationMonths || internshipDuration || '').trim();

    if (!finalComp) {
      return res.status(400).json({ success: false, message: 'Company name is required.' });
    }
    if (!finalRole) {
      return res.status(400).json({ success: false, message: 'Job role / designation is required.' });
    }

    const profile = await getOrCreateProfile(req.user);
    const primaryGoal = typeof profile.careerGoal === 'object'
      ? (profile.careerGoal?.primaryGoal || 'Undecided')
      : (profile.careerGoal || 'Undecided');

    if (primaryGoal.toLowerCase() !== 'placement') {
      return res.status(403).json({
        success: false,
        message: 'Offer letter submission is only available for students choosing Placement as their career goal.',
      });
    }

    let form = await PlacementOfferLetterForm.findOne({ isActive: true });
    if (!form) {
      form = await PlacementOfferLetterForm.create({
        title: 'Institutional Placement & Internship Offer Letter Collection Form',
        instructions: 'Submit your official offer letters for On-Campus / Off-Campus Full-Time Job Offers and Internships.',
        isActive: true,
        customFields: [],
        submissions: [],
      });
    }

    if (!Array.isArray(form.submissions)) {
      form.submissions = [];
    }

    const isDirectFullTime = offerType === 'Job Offer' || offerType === 'Full Time';
    let computedEndDate = null;
    const monthsNum = parseInt(finalDuration, 10);
    const startDt = internshipStartDate || joiningDate;
    if (!isDirectFullTime && monthsNum > 0 && startDt) {
      const d = new Date(startDt);
      if (!isNaN(d.getTime())) {
        d.setMonth(d.getMonth() + monthsNum);
        computedEndDate = d.toISOString();
      }
    }

    const submissionId = `SUB_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const submissionData = {
      id: submissionId,
      submissionId,
      studentId: req.user._id || req.user.id,
      rollNumber: profile.rollNumber || req.user.rollNumber,
      studentName: profile.name || req.user.name,
      email: profile.email || req.user.email,
      department: profile.department || req.user.department,
      section: profile.section || 'A',
      currentCGPA: profile.currentCGPA || 0,
      offerType,
      companyName: finalComp,
      jobRole: finalRole,
      role: finalRole,
      packageCTC: finalPkg,
      ctcOrStipend: finalPkg,
      stipend: stipend ? String(stipend).trim() : (!isDirectFullTime ? finalPkg : ''),
      placementType,
      internshipDuration: finalDuration,
      durationMonths: finalDuration,
      internshipStartDate: startDt || null,
      internshipEndDate: computedEndDate,
      conversionStatus: isDirectFullTime ? 'Not Applicable' : 'Pending',
      fteConversionDetails: null,
      postInternshipOutcome: null,
      joiningDate: joiningDate || null,
      offerLetterUrl: offerLetterUrl ? String(offerLetterUrl).trim() : '',
      remarks: remarks ? String(remarks).trim() : '',
      customResponses: Object.keys(customFieldResponses).length > 0 ? customFieldResponses : customResponses,
      customFieldResponses: Object.keys(customFieldResponses).length > 0 ? customFieldResponses : customResponses,
      status: 'Pending Verification',
      verificationStatus: 'Pending',
      submittedAt: new Date(),
    };

    form.submissions.push(submissionData);
    await form.save();

    // Clear awaitingOfferLetter prompt flag if present on profile
    if (profile.placementStatus?.awaitingOfferLetter) {
      profile.placementStatus = {
        ...profile.placementStatus,
        awaitingOfferLetter: false,
      };
      await profile.save();
    }

    await logSystemEvent({
      performedBy: req.user,
      action: 'SUBMIT_OFFER_LETTER',
      message: `${req.user.name} (${profile.rollNumber}) submitted ${offerType} offer letter for ${finalComp} (${finalRole}).`,
    });

    await createNotification({
      recipientId: req.user._id || req.user.id,
      title: 'Offer Letter Submitted',
      message: `Your offer letter for ${finalComp} (${finalRole}) has been submitted and is pending verification by the Placement Cell.`,
      type: 'drive',
    });

    return res.status(200).json({
      success: true,
      message: 'Offer letter submitted successfully! It has been routed to the Placement Cell for verification.',
      submission: submissionData,
    });
  } catch (error) {
    console.error('Error submitting offer letter:', error);
    return res.status(500).json({ success: false, message: 'Failed to submit offer letter', error: error.message });
  }
});

// Post-Internship Conversion & Next Step Tracking Endpoint
router.put('/offer-letter/:submissionId/conversion', async (req, res) => {
  try {
    const { submissionId } = req.params;
    const {
      conversionStatus, // 'Converted' | 'Not Converted'
      fteRole = '',
      fteCtc = '',
      fteJoiningDate = '',
      fteOfferLetterUrl = '',
      currentActivity = '', // 'Certifications for Upskilling' | 'Different Company Job' | 'Career Break' | 'Higher Studies' | 'Government Exam Prep / Join'
      postInternshipDetails = {},
    } = req.body;

    if (!['Converted', 'Not Converted'].includes(conversionStatus)) {
      return res.status(400).json({ success: false, message: 'conversionStatus must be Converted or Not Converted.' });
    }

    const form = await PlacementOfferLetterForm.findOne({ isActive: true });
    if (!form) {
      return res.status(404).json({ success: false, message: 'Offer letter form not found.' });
    }

    const subIndex = (form.submissions || []).findIndex(
      (s) => String(s.id || s.submissionId || s._id) === String(submissionId)
    );
    if (subIndex === -1) {
      return res.status(404).json({ success: false, message: 'Submission record not found.' });
    }

    const sub = form.submissions[subIndex];
    sub.conversionStatus = conversionStatus;
    sub.conversionUpdatedAt = new Date();

    if (conversionStatus === 'Converted') {
      sub.fteConversionDetails = {
        fteRole: fteRole.trim(),
        fteCtc: fteCtc.trim(),
        fteJoiningDate: fteJoiningDate || null,
        fteOfferLetterUrl: fteOfferLetterUrl.trim(),
      };
      sub.offerLetterUrl = fteOfferLetterUrl.trim() || sub.offerLetterUrl;
      sub.offerType = 'Both';
      sub.jobRole = fteRole.trim() || sub.jobRole;
      sub.packageCTC = fteCtc.trim() || sub.packageCTC;
      sub.status = 'Pending Verification';
      sub.verificationStatus = 'Pending';
    } else {
      sub.postInternshipOutcome = {
        currentActivity,
        details: postInternshipDetails,
        recordedAt: new Date(),
      };
    }

    form.submissions[subIndex] = sub;
    await form.save();

    await logSystemEvent({
      performedBy: req.user,
      action: 'INTERNSHIP_CONVERSION_UPDATE',
      message: `${req.user.name} updated internship conversion for ${sub.companyName}: ${conversionStatus}${conversionStatus === 'Not Converted' ? ` (${currentActivity})` : ''}`,
    });

    return res.status(200).json({
      success: true,
      message: conversionStatus === 'Converted'
        ? 'Full-Time Conversion Offer Letter submitted for verification!'
        : `Post-internship status (${currentActivity}) recorded successfully.`,
      submission: sub,
    });
  } catch (error) {
    console.error('Error updating conversion status:', error);
    return res.status(500).json({ success: false, message: 'Failed to update conversion status', error: error.message });
  }
});

// ============================================================================
// 4. CENTRALIZED COMMUNICATION CHANNELS FOR STUDENTS
// ============================================================================
router.get('/communication/messages', async (req, res) => {
  try {
    const profile = await getOrCreateProfile(req.user);
    const { channel = 'all', search = '' } = req.query;

    const rawDept = profile.department || req.user.department || '';
    const deptAliases = getDepartmentAliases(rawDept);
    const query = {};

    // Channel filter
    if (channel && channel !== 'all') {
      query.channel = channel;
    }

    // Role-based visibility for students
    // 1. Placement Announcements: all students can read
    // 2. Placement Queries: all students can read and post
    // 3. Department Channel: only students of this department
    // 4. Mentorship Channel: only mentees of assigned mentor
    // 5. General Channel: all
    query.$or = [
      { channel: { $in: ['placement_announcements', 'placement_queries', 'general_channel', 'general'] } },
      { channel: 'department_channel', department: { $in: deptAliases } },
      { channel: 'mentorship_channel', targetGroup: { $in: ['all', 'mentees'] }, department: { $in: deptAliases } },
    ];

    if (search && search.trim()) {
      const q = search.trim();
      query.$and = [
        {
          $or: [
            { subject: { $regex: q, $options: 'i' } },
            { content: { $regex: q, $options: 'i' } },
            { 'sender.name': { $regex: q, $options: 'i' } },
          ],
        },
      ];
    }

    const messages = await CommunicationMessage.find(query)
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    return res.status(200).json({
      success: true,
      count: messages.length,
      messages,
    });
  } catch (error) {
    console.error('Error fetching student communication messages:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch messages', error: error.message });
  }
});

router.post('/communication/messages', async (req, res) => {
  try {
    const { channel, subject, content, priority = 'Normal', driveId = null } = req.body;
    const profile = await getOrCreateProfile(req.user);

    // Read-only check: students cannot broadcast in placement_announcements
    if (channel === 'placement_announcements') {
      return res.status(403).json({
        success: false,
        message: 'Placement Announcements channel is broadcast-only by the Placement Officer. Post your questions in Placement Queries.',
      });
    }

    if (!subject || !content) {
      return res.status(400).json({ success: false, message: 'Subject and content are required.' });
    }

    const newMessage = new CommunicationMessage({
      sender: {
        userId: req.user._id,
        name: profile.name || req.user.name,
        email: profile.email || req.user.email,
        role: 'student',
      },
      department: profile.department || req.user.department || 'CSE',
      messageType: channel === 'placement_queries' ? 'enquiry' : 'message',
      channel: channel || 'general_channel',
      driveId: driveId || null,
      subject,
      content,
      priority,
      targetGroup: 'all',
      isReadOnly: false,
    });

    await newMessage.save();

    return res.status(201).json({
      success: true,
      message: 'Message posted successfully',
      communication: newMessage,
    });
  } catch (error) {
    console.error('Error posting student message:', error);
    return res.status(500).json({ success: false, message: 'Failed to post message', error: error.message });
  }
});

router.post('/communication/messages/:id/reply', async (req, res) => {
  try {
    const { id } = req.params;
    const { content } = req.body;
    const profile = await getOrCreateProfile(req.user);

    if (!content || !content.trim()) {
      return res.status(400).json({ success: false, message: 'Reply content cannot be empty.' });
    }

    const message = await CommunicationMessage.findById(id);
    if (!message) {
      return res.status(404).json({ success: false, message: 'Message not found' });
    }

    const reply = {
      sender: {
        userId: req.user._id,
        name: profile.name || req.user.name,
        role: 'student',
      },
      content: content.trim(),
      createdAt: new Date(),
    };

    message.replies.push(reply);
    await message.save();

    // Notify original sender
    if (String(message.sender.userId) !== String(req.user._id)) {
      await createNotification({
        recipient: message.sender.userId,
        title: 'New Reply Received',
        message: `${profile.name} replied to your message: "${message.subject}"`,
        type: 'communication',
        metadata: { messageId: message._id },
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Reply sent successfully',
      replies: message.replies,
    });
  } catch (error) {
    console.error('Error replying to message:', error);
    return res.status(500).json({ success: false, message: 'Failed to send reply', error: error.message });
  }
});

module.exports = router;
