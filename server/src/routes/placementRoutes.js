const express = require('express');
const router = express.Router();
const multer = require('multer');
const xlsx = require('xlsx');
const User = require('../models/User');
const StudentProfile = require('../models/StudentProfile');
const DepartmentDrive = require('../models/DepartmentDrive');
const PlacementPolicy = require('../models/PlacementPolicy');
const PlacementUnwillingness = require('../models/PlacementUnwillingness');
const PlacementOfferLetterForm = require('../models/PlacementOfferLetterForm');
const CommunicationMessage = require('../models/CommunicationMessage');
const Notification = require('../models/Notification');
const { protect, authorize } = require('../middleware/auth');
const { createNotification, createBulkNotifications } = require('../services/notificationService');
const prisma = require('../prisma');
const { sendPlacementRoundEmail } = require('../utils/mailer');
const { logSystemEvent } = require('../utils/logger');
const { buildDepartmentFilter, getDepartmentAliases } = require('../utils/departments');
const { processBulkPlacementUpload } = require('../utils/placementBulkImport');

const placementExcelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (req, file, cb) => {
    if (file.originalname.match(/\.(xlsx|xls|csv)$/i)) {
      cb(null, true);
    } else {
      cb(new Error('Please upload a valid Excel (.xlsx, .xls) or CSV file.'));
    }
  },
});

const handlePlacementExcelFile = (req, res, next) => {
  placementExcelUpload.single('file')(req, res, (err) => {
    if (err) {
      return res.status(400).json({
        success: false,
        message: err.message || 'Invalid file upload. Please upload a valid .xlsx, .xls, or .csv file.',
      });
    }
    next();
  });
};

// Placement Officer and Admin access (with specific read-only allowances for Coordinators)
router.use(protect);

// Helper to check if a placed student meets post-placement criteria for a new drive
const checkPostPlacementEligibility = (studentProfile, drive, policy) => {
  if (!studentProfile.placementStatus || !studentProfile.placementStatus.isPlaced) {
    return { eligible: true };
  }

  // If already placed, check policy
  if (!policy || !policy.isConfigured) {
    return { eligible: true };
  }

  const currentCtcLpa = Number(studentProfile.placementStatus.packageCTC) || 0;

  // Extract drive CTC number
  let driveCtcLpa = 0;
  if (drive.roles && drive.roles.length > 0) {
    const ctcValues = drive.roles.map((r) => {
      const match = (r.ctc || '').match(/([0-9]+(\.[0-9]+)?)/);
      return match ? parseFloat(match[1]) : 0;
    });
    driveCtcLpa = Math.max(...ctcValues);
  }

  // Check Dream Tier exception (e.g. >= 10 LPA)
  if (policy.allowDreamUpgrade && driveCtcLpa >= (policy.dreamTierThresholdLpa || 10)) {
    return { eligible: true, reason: 'Eligible under Dream Company tier' };
  }

  // Check multiplier (e.g. 2x placed CTC)
  const requiredCtc = currentCtcLpa * (policy.ctcMultiplier || 2);
  if (driveCtcLpa >= requiredCtc) {
    return { eligible: true, reason: `Eligible: Drive CTC (${driveCtcLpa} LPA) meets ${policy.ctcMultiplier}x criteria` };
  }

  return {
    eligible: false,
    reason: `Excluded by Post-Placement Policy: Placed at ${currentCtcLpa} LPA. Requires at least ${requiredCtc} LPA or Dream Tier (>= ${policy.dreamTierThresholdLpa} LPA).`,
  };
};

// ==========================================
// 1. POST-PLACEMENT POLICY
// ==========================================

// @route   GET /api/placement/policy
// @desc    Get active post-placement policy for batch
router.get('/policy', async (req, res) => {
  try {
    const batch = req.query.batch || '2023-2027';
    let policy = await PlacementPolicy.findOne({ batch });

    if (!policy) {
      return res.status(200).json({
        success: true,
        isConfigured: false,
        message: 'Placement policy not yet configured for this batch.',
        policy: {
          batch,
          ctcMultiplier: 2,
          minCtcIncreaseLpa: 3,
          dreamTierThresholdLpa: 10,
          allowDreamUpgrade: true,
          maxOffersAllowed: 2,
          isConfigured: false,
        },
      });
    }

    return res.status(200).json({
      success: true,
      isConfigured: policy.isConfigured,
      policy,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   POST /api/placement/policy
// @desc    Set or update post-placement policy
router.post('/policy', authorize('placement_officer', 'admin'), async (req, res) => {
  try {
    const { batch, ctcMultiplier, minCtcIncreaseLpa, dreamTierThresholdLpa, allowDreamUpgrade, maxOffersAllowed, policyDescription } = req.body;

    const b = batch || '2023-2027';
    let policy = await PlacementPolicy.findOne({ batch: b });

    if (!policy) {
      policy = new PlacementPolicy({ batch: b });
    }

    if (ctcMultiplier !== undefined) policy.ctcMultiplier = Number(ctcMultiplier);
    if (minCtcIncreaseLpa !== undefined) policy.minCtcIncreaseLpa = Number(minCtcIncreaseLpa);
    if (dreamTierThresholdLpa !== undefined) policy.dreamTierThresholdLpa = Number(dreamTierThresholdLpa);
    if (allowDreamUpgrade !== undefined) policy.allowDreamUpgrade = Boolean(allowDreamUpgrade);
    if (maxOffersAllowed !== undefined) policy.maxOffersAllowed = Number(maxOffersAllowed);
    if (policyDescription) policy.policyDescription = policyDescription.trim();

    policy.isConfigured = true;
    policy.updatedBy = req.user._id;

    await policy.save();

    await logSystemEvent({
      level: 'info',
      module: 'placement',
      action: 'POLICY_UPDATED',
      message: `Placement Policy updated for batch ${b} by ${req.user.name}`,
      req,
    });

    return res.status(200).json({
      success: true,
      message: 'Post-placement criteria configured successfully.',
      policy,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// ==========================================
// 2. PLACEMENT-ONLY ANALYTICS DASHBOARD
// ==========================================

// @route   GET /api/placement/analytics
// @desc    Metrics restricted ONLY to students who opted for Placement
router.get('/analytics', authorize('placement_officer', 'admin'), async (req, res) => {
  try {
    const {
      batch = 'all',
      department = 'all',
      cgpaBracket = 'all',
      isPlaced = 'all',
      placementType = 'all',
      offerType = 'all',
      arrearFilter = 'all',
      search = '',
    } = req.query;

    // Strict constraint: ONLY students whose primary goal is Placement
    const filter = {
      'careerGoal.primaryGoal': 'Placement',
    };

    if (batch && batch !== 'all') {
      filter.batch = batch;
    }

    if (department && department !== 'all') {
      const deptClause = buildDepartmentFilter(department);
      if (deptClause && deptClause.department) filter.department = deptClause.department;
    }

    if (isPlaced !== 'all') {
      filter['placementStatus.isPlaced'] = isPlaced === 'true';
    }

    if (placementType !== 'all') {
      filter['placementStatus.placementType'] = placementType;
    }

    if (cgpaBracket !== 'all') {
      if (cgpaBracket === '9-10') filter.currentCGPA = { $gte: 9.0 };
      else if (cgpaBracket === '8-8.99') filter.currentCGPA = { $gte: 8.0, $lt: 9.0 };
      else if (cgpaBracket === '7-7.99') filter.currentCGPA = { $gte: 7.0, $lt: 8.0 };
      else if (cgpaBracket === '6-6.99') filter.currentCGPA = { $gte: 6.0, $lt: 7.0 };
      else if (cgpaBracket === 'below-6') filter.currentCGPA = { $lt: 6.0 };
    }

    if (arrearFilter !== 'all') {
      if (arrearFilter === 'zero_standing') filter.standingArrearsCount = 0;
      else if (arrearFilter === 'has_standing') filter.standingArrearsCount = { $gt: 0 };
      else if (arrearFilter === 'history_cleared') {
        filter.standingArrearsCount = 0;
        filter.historyArrearsCount = { $gt: 0 };
      }
    }

    if (search && search.trim()) {
      const s = search.trim();
      filter.$or = [
        { name: { $regex: s, $options: 'i' } },
        { rollNumber: { $regex: s, $options: 'i' } },
        { email: { $regex: s, $options: 'i' } },
        { 'placementStatus.companyName': { $regex: s, $options: 'i' } },
      ];
    }

    // Always sort by rollNumber ascending & count drives in parallel
    const [students, totalDrives, activeDrives] = await Promise.all([
      StudentProfile.find(filter)
        .sort({ rollNumber: 1 })
        .lean(),
      DepartmentDrive.countDocuments({ driveScope: 'college_wide' }),
      DepartmentDrive.countDocuments({ driveScope: 'college_wide', status: 'Active' }),
    ]);

    const totalAspirants = students.length;
    const placedStudents = students.filter((s) => s.placementStatus && s.placementStatus.isPlaced);
    const unplacedStudents = students.filter((s) => !s.placementStatus || !s.placementStatus.isPlaced);

    const placementRate = totalAspirants > 0 ? ((placedStudents.length / totalAspirants) * 100).toFixed(1) : 0;

    const salaryList = placedStudents
      .map((s) => Number(s.placementStatus.packageCTC) || 0)
      .filter((sal) => sal > 0);

    const avgCtc = salaryList.length > 0 ? (salaryList.reduce((a, b) => a + b, 0) / salaryList.length).toFixed(2) : 0;
    const highestCtc = salaryList.length > 0 ? Math.max(...salaryList).toFixed(2) : 0;

    salaryList.sort((a, b) => a - b);
    const medianCtc =
      salaryList.length > 0
        ? (salaryList.length % 2 === 0
            ? (salaryList[salaryList.length / 2 - 1] + salaryList[salaryList.length / 2]) / 2
            : salaryList[Math.floor(salaryList.length / 2)]
          ).toFixed(2)
        : 0;

    // Department-wise distribution
    const departmentBreakdown = {};
    students.forEach((st) => {
      const dept = st.department || 'Unknown';
      if (!departmentBreakdown[dept]) {
        departmentBreakdown[dept] = { total: 0, placed: 0, unplaced: 0 };
      }
      departmentBreakdown[dept].total += 1;
      if (st.placementStatus && st.placementStatus.isPlaced) {
        departmentBreakdown[dept].placed += 1;
      } else {
        departmentBreakdown[dept].unplaced += 1;
      }
    });

    // Company-wise placements
    const companyHires = {};
    placedStudents.forEach((st) => {
      const comp = st.placementStatus.companyName || 'Other Company';
      companyHires[comp] = (companyHires[comp] || 0) + 1;
    });

    const companyLeaderboard = Object.entries(companyHires)
      .map(([company, count]) => ({ company, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    return res.status(200).json({
      success: true,
      metrics: {
        totalAspirants,
        totalPlaced: placedStudents.length,
        totalUnplaced: unplacedStudents.length,
        placementRate: Number(placementRate),
        avgCtc: Number(avgCtc),
        highestCtc: Number(highestCtc),
        medianCtc: Number(medianCtc),
        totalDrives,
        activeDrives,
      },
      departmentBreakdown,
      companyLeaderboard,
      // Default roll number sorted list for floating records window
      students,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   GET /api/placement/students
// @desc    Placement Aspirants directory list
router.get('/students', authorize('placement_officer', 'admin'), async (req, res) => {
  try {
    const { batch, department, isPlaced, cgpaBracket, arrearFilter, search } = req.query;

    const filter = { 'careerGoal.primaryGoal': 'Placement' };

    if (batch && batch !== 'all') filter.batch = batch;
    if (department && department !== 'all') {
      const deptClause = buildDepartmentFilter(department);
      if (deptClause && deptClause.department) filter.department = deptClause.department;
    }
    if (isPlaced && isPlaced !== 'all') filter['placementStatus.isPlaced'] = isPlaced === 'true';

    if (cgpaBracket && cgpaBracket !== 'all') {
      if (cgpaBracket === '9-10') filter.currentCGPA = { $gte: 9.0 };
      else if (cgpaBracket === '8-8.99') filter.currentCGPA = { $gte: 8.0, $lt: 9.0 };
      else if (cgpaBracket === '7-7.99') filter.currentCGPA = { $gte: 7.0, $lt: 8.0 };
      else if (cgpaBracket === '6-6.99') filter.currentCGPA = { $gte: 6.0, $lt: 7.0 };
      else if (cgpaBracket === 'below-6') filter.currentCGPA = { $lt: 6.0 };
    }

    if (arrearFilter && arrearFilter !== 'all') {
      if (arrearFilter === 'zero_standing') filter.standingArrearsCount = 0;
      else if (arrearFilter === 'has_standing') filter.standingArrearsCount = { $gt: 0 };
    }

    if (search && search.trim()) {
      const s = search.trim();
      filter.$or = [
        { name: { $regex: s, $options: 'i' } },
        { rollNumber: { $regex: s, $options: 'i' } },
        { email: { $regex: s, $options: 'i' } },
      ];
    }

    const students = await StudentProfile.find(filter)
      .sort({ rollNumber: 1 })
      .lean();

    return res.status(200).json({
      success: true,
      count: students.length,
      students,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   GET /api/placement/students/:id
// @desc    Get single student profile
router.get('/students/:id', async (req, res) => {
  try {
    const student = await StudentProfile.findOne({
      $or: [{ _id: req.params.id }, { userId: req.params.id }],
    }).populate('mentorId', 'name email department');

    if (!student) {
      return res.status(404).json({ success: false, message: 'Student profile not found.' });
    }

    return res.status(200).json({ success: true, student });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   PUT /api/placement/students/:id/remarks
// @desc    Update placement remarks for QS I-Gauge Excel 1 & Student Profiling
router.put('/students/:id/remarks', async (req, res) => {
  try {
    const { placementRemarks, entrepreneurshipRemarks, higherStudiesRemarks, generalRemarks } = req.body;
    const profile = await StudentProfile.findOne({
      $or: [{ _id: req.params.id }, { userId: req.params.id }],
    });
    if (!profile) {
      return res.status(404).json({ success: false, message: 'Student profile not found.' });
    }

    profile.mentorRemarks = {
      placementRemarks: placementRemarks !== undefined ? placementRemarks : (profile.mentorRemarks?.placementRemarks || ''),
      entrepreneurshipRemarks: entrepreneurshipRemarks !== undefined ? entrepreneurshipRemarks : (profile.mentorRemarks?.entrepreneurshipRemarks || ''),
      higherStudiesRemarks: higherStudiesRemarks !== undefined ? higherStudiesRemarks : (profile.mentorRemarks?.higherStudiesRemarks || ''),
      generalRemarks: generalRemarks !== undefined ? generalRemarks : (profile.mentorRemarks?.generalRemarks || ''),
      updatedByName: req.user.name,
      updatedAt: new Date(),
    };

    await profile.save();

    return res.status(200).json({
      success: true,
      message: 'Student remarks updated successfully.',
      mentorRemarks: profile.mentorRemarks,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   POST /api/placement/students/:id/mark-placed
// @desc    Mark a placement aspirant as Placed & notify/prompt student to submit offer letter
router.post('/students/:id/mark-placed', authorize('placement_officer', 'admin'), async (req, res) => {
  try {
    const {
      companyName,
      jobRole = 'Software Engineer',
      packageCTC = '7 LPA',
      placementType = 'On-Campus',
      offerType = 'Job Offer',
    } = req.body;

    if (!companyName || !companyName.trim()) {
      return res.status(400).json({ success: false, message: 'Company name is required.' });
    }

    const profile = await StudentProfile.findOne({
      $or: [{ _id: req.params.id }, { userId: req.params.id }],
    });

    if (!profile) {
      return res.status(404).json({ success: false, message: 'Student profile not found.' });
    }

    const ctcMatch = String(packageCTC).match(/[0-9]+(\.[0-9]+)?/);
    const ctcNum = ctcMatch ? parseFloat(ctcMatch[0]) : 0;

    profile.placedCompany = companyName.trim();
    profile.placedPackageLPA = ctcNum;
    profile.placedRole = jobRole.trim();
    profile.placementMode = placementType;
    profile.placementStatus = {
      isPlaced: true,
      placementType,
      offerType,
      companyName: companyName.trim(),
      packageCTC: ctcNum,
      jobRole: jobRole.trim(),
      awaitingOfferLetter: true,
      markedAt: new Date(),
    };

    if (!Array.isArray(profile.placementOffers)) {
      profile.placementOffers = [];
    }
    const existingIdx = profile.placementOffers.findIndex(
      (o) => (o.companyName || '').toLowerCase() === companyName.trim().toLowerCase()
    );
    const offerEntry = {
      companyName: companyName.trim(),
      jobRole: jobRole.trim(),
      packageCTC: ctcNum,
      placementType,
      offerType,
      dateOfOffer: new Date(),
    };
    if (existingIdx > -1) {
      profile.placementOffers[existingIdx] = offerEntry;
    } else {
      profile.placementOffers.push(offerEntry);
    }

    await profile.save();

    if (profile.userId) {
      await createNotification({
        recipientId: profile.userId,
        type: 'announcement',
        title: `Action Required: Submit Offer Letter for ${companyName.trim()}`,
        message: `Congratulations! The Placement Cell has marked you as Placed at ${companyName.trim()} (${jobRole.trim()} - ${packageCTC}). Please submit your official offer letter in the "Offer Letter Submission" tab.`,
        link: '/student?tab=offer_letters',
      });
    }

    await logSystemEvent({
      level: 'info',
      module: 'placement',
      action: 'STUDENT_MARKED_PLACED',
      message: `${req.user.name} marked ${profile.name} (${profile.rollNumber}) as Placed at ${companyName.trim()} (${jobRole.trim()})`,
      req,
    });

    return res.status(200).json({
      success: true,
      message: `${profile.name} marked as Placed at ${companyName.trim()} and automatically prompted to submit their offer letter.`,
      student: profile,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   GET /api/placement/students/bulk-placement-template
// @desc    Download sample Excel template for bulk marking students as Placed
router.get('/students/bulk-placement-template', authorize('placement_officer', 'admin'), (req, res) => {
  try {
    const sample = [
      {
        'Roll No': '23BCS001',
        'College Email': 'student1@kct.ac.in',
        'Name': 'Sample Student 1',
        'Placed?': 'Yes',
        'Company Name': 'Infosys',
        'Job Location': 'Bangalore',
        'Job Role': 'Systems Engineer - Trainee',
        'Placement Mode': 'On campus',
        'Offer Type': 'Full-Time only',
        'Package CTC': '3.6 lakhs',
      },
      {
        'Roll No': '23BCS002',
        'College Email': 'student2@kct.ac.in',
        'Name': 'Sample Student 2',
        'Placed?': 'Yes',
        'Company Name': 'IBM',
        'Job Location': 'Bangalore',
        'Job Role': 'Research Intern',
        'Placement Mode': 'On campus',
        'Offer Type': 'Internship only',
        'Package CTC': '50.000',
      },
    ];
    const ws = xlsx.utils.json_to_sheet(sample);
    const wb = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(wb, ws, 'Placement_Bulk_Update');
    const buffer = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });

    res.setHeader('Content-Disposition', 'attachment; filename="Bulk_Placement_Update_Template.xlsx"');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return res.send(buffer);
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to generate placement template.' });
  }
});

// @route   POST /api/placement/students/bulk-mark-placed
// @desc    Upload Excel to bulk match existing students and update their placement status & offers
router.post('/students/bulk-mark-placed', authorize('placement_officer', 'admin'), handlePlacementExcelFile, async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: 'Please upload an Excel (.xlsx, .xls) or CSV file.' });
  }

  try {
    const rawResults = await processBulkPlacementUpload({
      fileBuffer: req.file.buffer,
      originalName: req.file.originalname,
      performedByUser: req.user,
    });

    const { notificationsToSend, ...results } = rawResults;

    // Dispatch offer-letter prompt notifications asynchronously without blocking response
    if (Array.isArray(notificationsToSend) && notificationsToSend.length > 0) {
      Promise.allSettled(
        notificationsToSend.map((n) =>
          createNotification({
            recipientId: n.userId,
            type: 'announcement',
            title: `Action Required: Submit Offer Letter for ${n.companyName}`,
            message: `Congratulations! The Placement Cell has recorded your placement at ${n.companyName} (${n.jobRole} - ${n.packageText}). Please submit your official offer letter in the "Offer Letter Submission" tab.`,
            link: '/student?tab=offer_letters',
          })
        )
      ).catch((err) => console.warn('Bulk placement notification warning:', err.message));
    }

    await logSystemEvent({
      level: results.failedCount > 0 ? 'warn' : 'info',
      module: 'placement',
      action: 'BULK_STUDENTS_MARKED_PLACED',
      message: `${req.user.name} bulk-updated placement data from '${req.file.originalname}': ${results.placedCount} student(s) marked placed (${results.offersRecordedCount} offer(s)), ${results.unplacedSkippedCount} unplaced skipped, ${results.failedCount} failed.`,
      req,
      details: {
        fileName: req.file.originalname,
        totalRows: results.totalRows,
        placedCount: results.placedCount,
        offersRecordedCount: results.offersRecordedCount,
        unplacedSkippedCount: results.unplacedSkippedCount,
        failedCount: results.failedCount,
      },
    });

    return res.status(200).json({
      success: true,
      message: `Processed ${results.totalRows} row(s): ${results.placedCount} student(s) marked Placed (${results.offersRecordedCount} offer(s) recorded).`,
      results,
    });
  } catch (error) {
    const status = error.statusCode || 500;
    return res.status(status).json({ success: false, message: error.message });
  }
});

// @route   GET /api/placement/volunteers/candidates
// @desc    Search students who can be assigned as Placement Volunteers for a drive
router.get('/volunteers/candidates', authorize('placement_officer', 'admin'), async (req, res) => {
  try {
    const search = (req.query.search || '').trim().toLowerCase();
    const students = await prisma.studentProfile.findMany({
      select: {
        id: true,
        userId: true,
        name: true,
        rollNumber: true,
        email: true,
        department: true,
        section: true,
      },
      orderBy: { rollNumber: 'asc' },
    });

    const filtered = search
      ? students.filter(
          (s) =>
            (s.name || '').toLowerCase().includes(search) ||
            (s.rollNumber || '').toLowerCase().includes(search) ||
            (s.email || '').toLowerCase().includes(search) ||
            (s.department || '').toLowerCase().includes(search)
        )
      : students;

    return res.status(200).json({
      success: true,
      candidates: filtered.slice(0, 60),
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// ==========================================
// 3. PLACEMENT DRIVES (CRUD + ROUNDS + EVALUATION)
// ==========================================

// @route   GET /api/placement/drives
// @desc    Get all college-wide / placement officer drives
router.get('/drives', async (req, res) => {
  try {
    const { status, department } = req.query;
    const query = { driveScope: 'college_wide' };

    if (status && status !== 'all') query.status = status;
    if (department && department !== 'all') query.eligibleDepartments = department;

    const drives = await DepartmentDrive.find(query)
      .sort({ createdAt: -1 })
      .populate('createdBy', 'name email role');

    return res.status(200).json({
      success: true,
      count: drives.length,
      drives,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   POST /api/placement/drives
// @desc    Create a new college-wide Placement Drive & auto-create Channels 2 & 3
router.post('/drives', authorize('placement_officer', 'admin'), async (req, res) => {
  try {
    const {
      companyName,
      jobLocation,
      companyDescription,
      eligibleDepartments,
      offerType,
      internshipDurationMonths,
      stipend,
      minCGPA,
      standingArrearsAllowed,
      maxStandingArrears,
      historyArrearsAllowed,
      maxHistoryArrears,
      roles,
      maxRoleChoicesAllowed,
      optInDeadline,
      driveDate,
      applicationDeadline,
      customFormFields,
      rounds,
      volunteers,
    } = req.body;

    if (!companyName || !jobLocation || !optInDeadline) {
      return res.status(400).json({
        success: false,
        message: 'companyName, jobLocation, and optInDeadline are required.',
      });
    }

    const departmentsList = Array.isArray(eligibleDepartments) && eligibleDepartments.length > 0
      ? eligibleDepartments
      : ['CSE', 'IT', 'ECE', 'EEE', 'MECH', 'CIVIL', 'AIDS'];

    const drive = new DepartmentDrive({
      companyName: companyName.trim(),
      jobLocation: jobLocation.trim(),
      companyDescription: companyDescription || '',
      department: 'All Departments',
      driveScope: 'college_wide',
      isDepartmentSpecific: false,
      eligibleDepartments: departmentsList,
      offerType: offerType || 'Full Time',
      internshipDurationMonths: Number(internshipDurationMonths) || 0,
      stipend: stipend || '',
      minCGPA: Number(minCGPA) || 0,
      standingArrearsAllowed: Boolean(standingArrearsAllowed),
      maxStandingArrears: Number(maxStandingArrears) || 0,
      historyArrearsAllowed: Boolean(historyArrearsAllowed),
      maxHistoryArrears: Number(maxHistoryArrears) || 0,
      roles: Array.isArray(roles) && roles.length > 0 ? roles : [
        {
          roleName: 'Graduate Trainee Engineer',
          ctc: '7 LPA',
          minCGPA: Number(minCGPA) || 0,
          standingArrearsAllowed: Boolean(standingArrearsAllowed),
          maxStandingArrears: Number(maxStandingArrears) || 0,
          historyArrearsAllowed: Boolean(historyArrearsAllowed),
          maxHistoryArrears: Number(maxHistoryArrears) || 0,
        },
      ],
      maxRoleChoicesAllowed: Number(maxRoleChoicesAllowed) || 1,
      optInDeadline: new Date(optInDeadline),
      driveDate: driveDate ? new Date(driveDate) : null,
      applicationDeadline: applicationDeadline ? new Date(applicationDeadline) : null,
      customFormFields: Array.isArray(customFormFields) ? customFormFields : [],
      rounds: Array.isArray(rounds) && rounds.length > 0 ? rounds : [
        { roundNumber: 1, roundName: 'Aptitude Assessment' },
        { roundNumber: 2, roundName: 'Coding Assessment' },
        { roundNumber: 3, roundName: 'Technical Interview' },
        { roundNumber: 4, roundName: 'HR Interview' },
      ],
      volunteers: Array.isArray(volunteers) ? volunteers : [],
      createdBy: req.user._id,
      status: 'Active',
    });

    await drive.save();

    // AUTO-CREATE Placement Announcements & Queries Threads in parallel
    const senderObj = {
      userId: req.user._id,
      name: req.user.name,
      email: req.user.email,
      role: req.user.role,
    };

    await Promise.all([
      CommunicationMessage.create({
        sender: senderObj,
        department: 'Placement Cell',
        channel: 'placement_announcements',
        driveId: drive._id,
        isReadOnly: true,
        messageType: 'announcement',
        subject: `[Drive Announcement] ${drive.companyName} - Campus Recruitment Details & Schedules`,
        content: `Official announcement thread for ${drive.companyName}.\nOffer Type: ${drive.offerType} (${drive.offerType.includes('Intern') ? drive.internshipDurationMonths + ' Months' : ''})\nLocation: ${drive.jobLocation}\nEligible Departments: ${departmentsList.join(', ')}\nOpt-in Deadline: ${new Date(drive.optInDeadline).toLocaleString()}.\nFurther updates, round dates, and shortlisted student lists will be published on this thread.`,
        priority: 'Important',
        targetGroup: 'all',
      }),
      CommunicationMessage.create({
        sender: senderObj,
        department: 'Placement Cell',
        channel: 'placement_queries',
        driveId: drive._id,
        isReadOnly: false,
        messageType: 'enquiry',
        subject: `[Queries] ${drive.companyName} - Student Doubts & Clarifications`,
        content: `Official doubt resolution thread for ${drive.companyName}. Students can ask any questions regarding eligibility, role, CTC, test timings, or interview process here. Placement officers will answer.`,
        priority: 'Normal',
        targetGroup: 'all',
      }),
    ]);

    // Notify all placement-opted eligible students via single bulk insert
    const [policy, eligibleStudents] = await Promise.all([
      PlacementPolicy.findOne({ batch: '2023-2027' }),
      StudentProfile.find({
        'careerGoal.primaryGoal': 'Placement',
        department: { $in: departmentsList },
        currentCGPA: { $gte: drive.minCGPA || 0 },
        ...(drive.standingArrearsAllowed ? {} : { standingArrearsCount: 0 }),
      }).select('userId name placementStatus'),
    ]);

    const recipientIds = eligibleStudents
      .filter((st) => checkPostPlacementEligibility(st, drive, policy).eligible && st.userId)
      .map((st) => st.userId);

    if (recipientIds.length > 0) {
      await createBulkNotifications({
        recipientIds,
        type: 'announcement',
        title: `New Placement Drive: ${drive.companyName}`,
        message: `${drive.companyName} is hiring for ${drive.offerType}. Opt-in before ${new Date(drive.optInDeadline).toLocaleDateString()}.`,
        link: '/placement',
      });
    }

    await logSystemEvent({
      level: 'info',
      module: 'placement',
      action: 'DRIVE_POSTED',
      message: `Placement Drive for '${drive.companyName}' posted by ${req.user.name}`,
      req,
    });

    return res.status(201).json({
      success: true,
      message: `Drive for ${drive.companyName} created, Channels 2 & 3 initialized, and eligible students notified.`,
      drive,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   PUT /api/placement/drives/:id
// @desc    Update drive details (syncing all creation fields + volunteers)
router.put('/drives/:id', authorize('placement_officer', 'admin'), async (req, res) => {
  try {
    const drive = await DepartmentDrive.findById(req.params.id);
    if (!drive) {
      return res.status(404).json({ success: false, message: 'Drive not found.' });
    }

    const updates = { ...req.body };
    delete updates._id;
    delete updates.id;

    Object.assign(drive, updates);
    if (Array.isArray(updates.eligibleDepartments)) {
      drive.departmentsEligible = updates.eligibleDepartments;
    }
    if (Array.isArray(updates.roles)) {
      drive.jobRoles = updates.roles;
    }
    if (Array.isArray(updates.customFormFields)) {
      drive.customFields = updates.customFormFields;
    }

    await drive.save();

    return res.status(200).json({
      success: true,
      message: `Drive details for ${drive.companyName} updated successfully.`,
      drive,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   PUT /api/placement/drives/:id/volunteers
// @desc    Add or update student placement volunteers for a drive
router.put('/drives/:id/volunteers', authorize('placement_officer', 'admin'), async (req, res) => {
  try {
    const { volunteers } = req.body;
    if (!Array.isArray(volunteers)) {
      return res.status(400).json({ success: false, message: 'volunteers array is required.' });
    }

    const drive = await DepartmentDrive.findById(req.params.id);
    if (!drive) {
      return res.status(404).json({ success: false, message: 'Drive not found.' });
    }

    drive.volunteers = volunteers;
    await drive.save();

    const volunteerUserIds = volunteers.map((v) => v.userId || v.studentId).filter(Boolean);
    if (volunteerUserIds.length > 0) {
      await createBulkNotifications({
        recipientIds: volunteerUserIds,
        type: 'announcement',
        title: `Placement Volunteer Assigned: ${drive.companyName}`,
        message: `You have been assigned as a Placement Volunteer for ${drive.companyName}. You can now manage and track round-level outcomes for this drive from your dashboard.`,
      });
    }

    return res.status(200).json({
      success: true,
      message: `Volunteers updated for ${drive.companyName} (${volunteers.length} student(s)).`,
      volunteers: drive.volunteers,
      drive,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   DELETE /api/placement/drives/:id
// @desc    Delete drive & clean up related communication threads
router.delete('/drives/:id', authorize('placement_officer', 'admin'), async (req, res) => {
  try {
    const drive = await DepartmentDrive.findById(req.params.id);
    if (!drive) {
      return res.status(404).json({ success: false, message: 'Drive not found.' });
    }

    await Promise.all([
      DepartmentDrive.findByIdAndDelete(req.params.id),
      prisma.communicationMessage.deleteMany({
        where: { driveId: String(req.params.id) },
      }),
    ]);

    await logSystemEvent({
      level: 'warn',
      module: 'placement',
      action: 'DRIVE_DELETED',
      message: `Drive '${drive.companyName}' and its communication threads were deleted by ${req.user.name}`,
      req,
    });

    return res.status(200).json({
      success: true,
      message: `Drive ${drive.companyName} and all related communication threads deleted successfully.`,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Helper: Check if logged-in user can evaluate rounds (Officer, Coordinator, Admin, or assigned Student Volunteer)
const isAuthorizedEvaluator = (user, drive) => {
  if (['placement_officer', 'placement_coordinator', 'department_coordinator', 'admin'].includes(user.role)) {
    return true;
  }
  if (user.role === 'student' && Array.isArray(drive.volunteers)) {
    const userIdStr = String(user._id || user.id || '');
    const userRoll = (user.rollNumber || '').trim().toUpperCase();
    return drive.volunteers.some((v) =>
      (v.userId && String(v.userId) === userIdStr) ||
      (v.studentId && String(v.studentId) === userIdStr) ||
      (userRoll && v.rollNumber && v.rollNumber.trim().toUpperCase() === userRoll)
    );
  }
  return false;
};

// @route   GET /api/placement/drives/:id/evaluations
// @desc    Get student round evaluations for a drive (Accessible to officers & drive volunteers)
router.get('/drives/:id/evaluations', async (req, res) => {
  try {
    const drive = await DepartmentDrive.findById(req.params.id);
    if (!drive) {
      return res.status(404).json({ success: false, message: 'Drive not found.' });
    }

    if (!isAuthorizedEvaluator(req.user, drive)) {
      return res.status(403).json({ success: false, message: 'You are not authorized to view round evaluations for this drive.' });
    }

    if (!Array.isArray(drive.roundEvaluations)) {
      drive.roundEvaluations = [];
    }

    // If evaluations don't exist yet for opted-in students, initialize them
    const optInsList = drive.optIns || drive.optInStudents || [];
    const optedInStudents = optInsList.filter((o) => o && o.status === 'Opted-In');

    let updated = false;
    for (const opt of optedInStudents) {
      const optIdStr = String(opt.studentId || opt._id || '');
      const optRoll = (opt.rollNumber || '').trim().toUpperCase();
      const exists = drive.roundEvaluations.some((e) => {
        const eIdStr = String(e.studentId || e._id || '');
        const eRoll = (e.rollNumber || '').trim().toUpperCase();
        return (optIdStr && eIdStr === optIdStr) || (optRoll && eRoll === optRoll);
      });

      if (!exists) {
        drive.roundEvaluations.push({
          studentId: opt.studentId,
          rollNumber: opt.rollNumber,
          studentName: opt.studentName,
          department: opt.department,
          rounds: (drive.rounds || []).map((r) => ({
            roundNumber: r.roundNumber,
            roundName: r.roundName,
            status: 'Pending', // Initial clean state before round is evaluated
            remarks: '',
          })),
          finalStatus: 'Not Placed',
          placedRole: '',
          placedCTC: '',
          absentCount: 0,
        });
        updated = true;
      }
    }

    if (updated) {
      await drive.save();
    }

    const evaluations = [...drive.roundEvaluations].sort((a, b) => (a.rollNumber || '').localeCompare(b.rollNumber || ''));

    return res.status(200).json({
      success: true,
      rounds: drive.rounds || [],
      volunteers: drive.volunteers || [],
      evaluations,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   PUT /api/placement/drives/:id/evaluations
// @desc    Update a student's round evaluation outcome (Passed / Failed / Absent / Placed)
router.put('/drives/:id/evaluations', async (req, res) => {
  try {
    const { studentId, roundNumber, status: rawStatus, remarks, isFinalRound, placedRole, placedCTC } = req.body;
    const status = rawStatus === 'Cleared' ? 'Passed' : rawStatus;

    const drive = await DepartmentDrive.findById(req.params.id);
    if (!drive) {
      return res.status(404).json({ success: false, message: 'Drive not found.' });
    }

    if (!isAuthorizedEvaluator(req.user, drive)) {
      return res.status(403).json({ success: false, message: 'Only placement officers or assigned drive volunteers can update round results.' });
    }

    if (!Array.isArray(drive.roundEvaluations)) {
      drive.roundEvaluations = [];
    }

    const targetStudentId = String(studentId || '');
    const targetRoll = (req.body.rollNumber || '').trim().toUpperCase();
    const evaluation = drive.roundEvaluations.find((e) => {
      const eIdStr = String(e.studentId || e._id || '');
      const eRoll = (e.rollNumber || '').trim().toUpperCase();
      return (targetStudentId && eIdStr === targetStudentId) || (targetRoll && eRoll === targetRoll);
    });

    if (!evaluation) {
      return res.status(404).json({ success: false, message: 'Evaluation record for student not found.' });
    }

    const roundIndex = evaluation.rounds.findIndex((r) => r.roundNumber === Number(roundNumber));
    if (roundIndex === -1) {
      return res.status(404).json({ success: false, message: `Round ${roundNumber} not found in drive.` });
    }

    const roundItem = evaluation.rounds[roundIndex];
    roundItem.status = status;
    if (remarks) roundItem.remarks = remarks;
    roundItem.updatedAt = new Date();

    const [studentUser, studentProfile] = await Promise.all([
      User.findById(evaluation.studentId || studentId),
      StudentProfile.findOne({
        $or: [
          { userId: String(evaluation.studentId || studentId) },
          ...(evaluation.rollNumber ? [{ rollNumber: evaluation.rollNumber }] : []),
        ],
      }),
    ]);

    // CASCADING RULES:
    if (status === 'Absent') {
      evaluation.absentCount = (evaluation.absentCount || 0) + 1;
      for (let i = roundIndex + 1; i < evaluation.rounds.length; i++) {
        evaluation.rounds[i].status = 'Absent';
        evaluation.rounds[i].remarks = 'Cascade Absent from Round ' + roundNumber;
      }
      evaluation.finalStatus = 'Not Placed';

      if (studentUser) {
        createNotification({
          recipientId: studentUser._id || studentUser.id,
          type: 'announcement',
          title: `URGENT: Marked Absent in ${drive.companyName} (${roundItem.roundName})`,
          message: `You were marked Absent. Submit valid proof via email to placement@college.edu within 24 hours.`,
        }).catch(() => {});

        sendPlacementRoundEmail({
          toEmail: studentUser.email,
          recipientName: studentUser.name,
          companyName: drive.companyName,
          roundName: roundItem.roundName,
          status: 'Absent',
          instructions: 'Submit your signed proof and reason via email to placement@college.edu immediately.',
        }).catch(() => {});
      }
    } else if (status === 'Failed') {
      for (let i = roundIndex + 1; i < evaluation.rounds.length; i++) {
        evaluation.rounds[i].status = '-';
      }
      evaluation.finalStatus = 'Not Placed';
    } else if (status === 'Passed') {
      const nextRound = evaluation.rounds[roundIndex + 1];
      if (nextRound && (nextRound.status === '-' || nextRound.status === 'Failed')) {
        nextRound.status = 'Pending';
      }

      if (studentUser) {
        createNotification({
          recipientId: studentUser._id || studentUser.id,
          type: 'announcement',
          title: `Round Cleared! ${drive.companyName} (${roundItem.roundName})`,
          message: `Congratulations! You have cleared ${roundItem.roundName}.${nextRound ? ` Prepare for Round ${nextRound.roundNumber}: ${nextRound.roundName}.` : ''}`,
        }).catch(() => {});

        sendPlacementRoundEmail({
          toEmail: studentUser.email,
          recipientName: studentUser.name,
          companyName: drive.companyName,
          roundName: roundItem.roundName,
          status: 'Passed',
          instructions: nextRound ? `Next round is ${nextRound.roundName}. Please be prepared.` : 'Awaiting final offer announcement.',
        }).catch(() => {});
      }
    }

    // Final Placement Marking
    if (isFinalRound || status === 'Placed' || req.body.finalStatus === 'Placed') {
      evaluation.finalStatus = 'Placed';
      evaluation.placedRole = placedRole || (drive.roles && drive.roles[0] ? drive.roles[0].roleName : 'Selected Role');
      evaluation.placedCTC = placedCTC || (drive.roles && drive.roles[0] ? drive.roles[0].ctc : 'CTC As Agreed');

      if (studentProfile) {
        const ctcMatch = String(evaluation.placedCTC || '').match(/[0-9]+(\.[0-9]+)?/);
        const ctcNum = ctcMatch ? parseFloat(ctcMatch[0]) : 0;
        studentProfile.placedCompany = drive.companyName;
        studentProfile.placedPackageLPA = ctcNum;
        studentProfile.placedRole = evaluation.placedRole;
        studentProfile.placementMode = 'On-Campus';
        studentProfile.placementStatus = {
          isPlaced: true,
          placementType: 'On-Campus',
          offerType: drive.offerType || 'Full Time',
          companyName: drive.companyName,
          packageCTC: ctcNum,
          jobRole: evaluation.placedRole,
          awaitingOfferLetter: true,
        };

        if (!Array.isArray(studentProfile.placementOffers)) {
          studentProfile.placementOffers = [];
        }
        const existingOfferIdx = studentProfile.placementOffers.findIndex(o =>
          (o.companyName || '').toLowerCase() === drive.companyName.toLowerCase()
        );
        const offerData = {
          companyName: drive.companyName,
          jobRole: evaluation.placedRole,
          packageCTC: ctcNum,
          placementType: 'On-Campus',
          offerType: drive.offerType || 'Full Time',
          dateOfOffer: new Date(),
        };
        if (existingOfferIdx > -1) {
          studentProfile.placementOffers[existingOfferIdx] = offerData;
        } else {
          studentProfile.placementOffers.push(offerData);
        }
        await studentProfile.save();
      }

      if (studentUser) {
        createNotification({
          recipientId: studentUser._id || studentUser.id,
          type: 'announcement',
          title: `CONGRATULATIONS! Placed at ${drive.companyName}!`,
          message: `You have been selected for ${evaluation.placedRole} at ${drive.companyName} (${evaluation.placedCTC}). Please upload your offer letter once received.`,
        }).catch(() => {});

        sendPlacementRoundEmail({
          toEmail: studentUser.email,
          recipientName: studentUser.name,
          companyName: drive.companyName,
          roundName: 'Final Offer',
          status: 'Placed',
          instructions: `Offer Role: ${evaluation.placedRole} | Package: ${evaluation.placedCTC}. Please submit your offer letter on the portal once issued.`,
        }).catch(() => {});
      }
    }

    await drive.save();

    const sortedEvaluations = [...drive.roundEvaluations].sort((a, b) => (a.rollNumber || '').localeCompare(b.rollNumber || ''));

    return res.status(200).json({
      success: true,
      message: `Evaluation for ${evaluation.studentName} updated successfully.`,
      evaluation,
      evaluations: sortedEvaluations,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   PUT /api/placement/drives/:id/evaluations/bulk
// @desc    Bulk mark selected candidates as Passed/Failed/Absent for a specific round
router.put('/drives/:id/evaluations/bulk', async (req, res) => {
  try {
    const { studentIds = [], roundNumber, status: rawStatus } = req.body;
    const status = rawStatus === 'Cleared' ? 'Passed' : rawStatus;
    if (!Array.isArray(studentIds) || studentIds.length === 0 || !roundNumber || !status) {
      return res.status(400).json({ success: false, message: 'studentIds, roundNumber, and status are required.' });
    }

    const drive = await DepartmentDrive.findById(req.params.id);
    if (!drive) {
      return res.status(404).json({ success: false, message: 'Drive not found.' });
    }

    if (!isAuthorizedEvaluator(req.user, drive)) {
      return res.status(403).json({ success: false, message: 'Unauthorized to update round evaluations.' });
    }

    if (!Array.isArray(drive.roundEvaluations)) {
      drive.roundEvaluations = [];
    }

    const idSet = new Set(studentIds.map(String));
    const notifyIds = [];
    let updatedCount = 0;

    for (const ev of drive.roundEvaluations) {
      const evIdStr = String(ev.studentId || ev._id || '');
      if (!idSet.has(evIdStr)) continue;

      const roundIndex = (ev.rounds || []).findIndex((r) => r.roundNumber === Number(roundNumber));
      if (roundIndex === -1) continue;

      ev.rounds[roundIndex].status = status;
      ev.rounds[roundIndex].updatedAt = new Date();
      updatedCount++;

      if (status === 'Passed') {
        const nextRound = ev.rounds[roundIndex + 1];
        if (nextRound && (nextRound.status === '-' || nextRound.status === 'Failed')) {
          nextRound.status = 'Pending';
        }
        if (ev.studentId) notifyIds.push(ev.studentId);
      } else if (status === 'Failed') {
        for (let i = roundIndex + 1; i < ev.rounds.length; i++) {
          ev.rounds[i].status = '-';
        }
        ev.finalStatus = 'Not Placed';
      } else if (status === 'Absent') {
        ev.absentCount = (ev.absentCount || 0) + 1;
        for (let i = roundIndex + 1; i < ev.rounds.length; i++) {
          ev.rounds[i].status = 'Absent';
          ev.rounds[i].remarks = 'Cascade Absent from Round ' + roundNumber;
        }
        ev.finalStatus = 'Not Placed';
      }
    }

    await drive.save();

    if (notifyIds.length > 0 && status === 'Passed') {
      const rnd = (drive.rounds || []).find((r) => r.roundNumber === Number(roundNumber));
      await createBulkNotifications({
        recipientIds: notifyIds,
        type: 'announcement',
        title: `Round Cleared! ${drive.companyName} (${rnd?.roundName || 'Round ' + roundNumber})`,
        message: `Congratulations! You have cleared ${rnd?.roundName || 'Round ' + roundNumber}. Check the portal for next round details.`,
      });
    }

    const sortedEvaluations = [...drive.roundEvaluations].sort((a, b) => (a.rollNumber || '').localeCompare(b.rollNumber || ''));

    return res.status(200).json({
      success: true,
      message: `Updated ${updatedCount} candidate(s) for Round ${roundNumber} -> ${status}.`,
      evaluations: sortedEvaluations,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   PUT /api/placement/drives/:id/rounds
// @desc    Add, modify, rename, or remove rounds of a drive dynamically
router.put('/drives/:id/rounds', authorize('placement_officer', 'placement_coordinator', 'department_coordinator', 'admin'), async (req, res) => {
  try {
    const { rounds } = req.body;
    if (!Array.isArray(rounds)) {
      return res.status(400).json({ success: false, message: 'rounds array is required.' });
    }

    const drive = await DepartmentDrive.findById(req.params.id);
    if (!drive) {
      return res.status(404).json({ success: false, message: 'Drive not found.' });
    }

    const formattedRounds = rounds.map((r, idx) => ({
      roundNumber: idx + 1,
      roundName: (r.roundName || `Round ${idx + 1}`).trim(),
    }));

    drive.rounds = formattedRounds;

    if (!Array.isArray(drive.roundEvaluations)) {
      drive.roundEvaluations = [];
    }

    // Synchronize round evaluations for all opted students
    drive.roundEvaluations.forEach((ev) => {
      const oldRoundsMap = new Map();
      (ev.rounds || []).forEach(oldR => {
        oldRoundsMap.set(oldR.roundNumber, oldR);
      });

      ev.rounds = formattedRounds.map((r) => {
        const existing = oldRoundsMap.get(r.roundNumber);
        return {
          roundNumber: r.roundNumber,
          roundName: r.roundName,
          status: existing ? existing.status : 'Failed',
          remarks: existing ? existing.remarks : '',
          updatedAt: existing ? existing.updatedAt : new Date(),
        };
      });
    });

    await drive.save();

    return res.status(200).json({
      success: true,
      message: 'Drive rounds updated and synchronized successfully.',
      rounds: drive.rounds,
      evaluations: drive.roundEvaluations,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// ==========================================
// 4. PLACEMENT UNWILLINGNESS FORM & SUBMISSIONS
// ==========================================

// @route   GET /api/placement/unwillingness/form
// @desc    Get active unwillingness form metadata
router.get('/unwillingness/form', async (req, res) => {
  try {
    let form = await PlacementUnwillingness.findOne({ isActive: true });
    if (!form) {
      const officer = await User.findOne({ role: 'placement_officer' });
      form = await PlacementUnwillingness.create({
        title: 'Placement Unwillingness Undertaking & Documentation Form',
        instructions: 'Mandatory undertaking form for students choosing Higher Studies or Entrepreneurship instead of campus placement. Upload your signed undertaking document.',
        createdBy: officer ? officer._id : req.user._id,
      });
    }

    return res.status(200).json({
      success: true,
      form,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   POST /api/placement/unwillingness/form
// @desc    Placement officer creates/updates unwillingness form definition
router.post('/unwillingness/form', authorize('placement_officer', 'admin'), async (req, res) => {
  try {
    const { title, instructions, sampleDocumentUrl, deadline, isActive, customFields } = req.body;

    let form = await PlacementUnwillingness.findOne({ isActive: true });
    if (!form) {
      form = new PlacementUnwillingness({ createdBy: req.user._id });
    }

    if (title) form.title = title.trim();
    if (instructions) form.instructions = instructions.trim();
    if (sampleDocumentUrl !== undefined) form.sampleDocumentUrl = sampleDocumentUrl;
    if (deadline) form.deadline = new Date(deadline);
    if (isActive !== undefined) form.isActive = Boolean(isActive);
    if (customFields && Array.isArray(customFields)) form.customFields = customFields;

    await form.save();

    // Notify all students NOT opted for placement
    const nonPlacementStudents = await StudentProfile.find({
      'careerGoal.primaryGoal': { $in: ['Higher Studies', 'Entrepreneurship'] },
    }).select('userId');

    for (const st of nonPlacementStudents) {
      await createNotification({
        recipientId: st.userId,
        senderUser: req.user,
        type: 'announcement',
        title: 'Action Required: Placement Unwillingness Undertaking Form',
        message: 'Please complete and submit the official Placement Unwillingness Form along with your signed undertaking.',
        relatedId: form._id,
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Unwillingness form published successfully and non-placement students notified.',
      form,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   POST /api/placement/unwillingness/submit
// @desc    Student submits placement unwillingness form (locks choice)
router.post('/unwillingness/submit', async (req, res) => {
  try {
    const { careerGoalChoice, reasonForUnwillingness, higherStudiesDetails, entrepreneurshipDetails, signedFormAttachment } = req.body;

    if (!careerGoalChoice || !reasonForUnwillingness) {
      return res.status(400).json({
        success: false,
        message: 'careerGoalChoice and reasonForUnwillingness are required.',
      });
    }

    let form = await PlacementUnwillingness.findOne({ isActive: true });
    if (!form) {
      return res.status(404).json({ success: false, message: 'Active unwillingness form not found.' });
    }

    // Check if student already submitted
    const existingIndex = form.submissions.findIndex((s) => s.studentId.toString() === req.user._id.toString());

    if (existingIndex !== -1 && form.submissions[existingIndex].isLocked && !form.submissions[existingIndex].allowPlacementSwitch) {
      return res.status(403).json({
        success: false,
        message: 'Your unwillingness form has already been submitted and locked. You cannot modify your choice without explicit permission from the Placement Officer.',
      });
    }

    const studentProfile = await StudentProfile.findOne({ userId: req.user._id });

    const submissionData = {
      studentId: req.user._id,
      rollNumber: studentProfile ? studentProfile.rollNumber : req.user.rollNumber || 'STU-000',
      name: req.user.name,
      email: req.user.email,
      department: studentProfile ? studentProfile.department : req.user.department || 'General',
      careerGoalChoice,
      higherStudiesDetails: higherStudiesDetails || {},
      entrepreneurshipDetails: entrepreneurshipDetails || {},
      reasonForUnwillingness: reasonForUnwillingness.trim(),
      signedFormAttachment: signedFormAttachment || '',
      customResponses: req.body.customResponses || {},
      parentAcknowledgmentAttached: true,
      isLocked: true, // Locked choice!
      allowPlacementSwitch: false,
      submittedAt: new Date(),
    };

    if (existingIndex !== -1) {
      form.submissions[existingIndex] = submissionData;
    } else {
      form.submissions.push(submissionData);
    }

    await form.save();

    // Lock student's profile career goal choice
    if (studentProfile) {
      studentProfile.careerGoal.primaryGoal = careerGoalChoice;
      await studentProfile.save();
    }

    return res.status(200).json({
      success: true,
      message: 'Placement unwillingness undertaking submitted and locked successfully.',
      submission: submissionData,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   GET /api/placement/unwillingness/submissions
// @desc    View all unwillingness submissions (Placement officer sees all; Coordinator sees their department only)
router.get('/unwillingness/submissions', async (req, res) => {
  try {
    const { department, careerGoalChoice, search } = req.query;

    const form = await PlacementUnwillingness.findOne({ isActive: true });
    if (!form) {
      return res.status(200).json({ success: true, count: 0, submissions: [] });
    }

    let submissions = form.submissions || [];

    // Coordinators can ONLY see their own department
    if (req.user.role === 'department_coordinator') {
      submissions = submissions.filter((s) => s.department === req.user.department);
    } else if (department && department !== 'all') {
      submissions = submissions.filter((s) => s.department === department);
    }

    if (careerGoalChoice && careerGoalChoice !== 'all') {
      submissions = submissions.filter((s) => s.careerGoalChoice === careerGoalChoice);
    }

    if (search && search.trim()) {
      const s = search.trim().toLowerCase();
      submissions = submissions.filter(
        (sub) =>
          sub.name.toLowerCase().includes(s) ||
          sub.rollNumber.toLowerCase().includes(s) ||
          sub.email.toLowerCase().includes(s)
      );
    }

    // Sort by rollNumber and ensure every submission exposes an _id fallback
    submissions = submissions.map((sub) => ({
      ...sub,
      _id: sub._id || sub.id || sub.submissionId || sub.studentId || sub.rollNumber,
    }));
    submissions.sort((a, b) => (a.rollNumber || '').localeCompare(b.rollNumber || ''));

    return res.status(200).json({
      success: true,
      count: submissions.length,
      submissions,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   PUT /api/placement/unwillingness/:submissionId/permit-placement
// @desc    Placement officer permits a locked student to switch back to Placement
router.put('/unwillingness/:submissionId/permit-placement', authorize('placement_officer', 'admin'), async (req, res) => {
  try {
    const targetId = String(req.params.submissionId || '').trim();
    const form = await PlacementUnwillingness.findOne({ isActive: true }) || await PlacementUnwillingness.findOne({});
    if (!form || !Array.isArray(form.submissions)) {
      return res.status(404).json({ success: false, message: 'Submission not found.' });
    }

    const subIndex = form.submissions.findIndex((s) =>
      String(s._id || '') === targetId ||
      String(s.id || '') === targetId ||
      String(s.submissionId || '') === targetId ||
      String(s.studentId || '') === targetId ||
      (s.rollNumber && s.rollNumber.trim().toUpperCase() === targetId.toUpperCase())
    );
    if (subIndex === -1) {
      return res.status(404).json({ success: false, message: 'Submission not found.' });
    }

    const sub = { ...form.submissions[subIndex] };
    sub.allowPlacementSwitch = true;
    sub.isLocked = false;
    sub.permittedBy = req.user._id || req.user.id;
    sub.permittedAt = new Date();
    form.submissions[subIndex] = sub;
    form.submissions = [...form.submissions];

    await form.save();

    // Allow student profile to select Placement
    const profile = await StudentProfile.findOne({
      $or: [
        ...(sub.studentId ? [{ userId: String(sub.studentId) }] : []),
        ...(sub.rollNumber ? [{ rollNumber: sub.rollNumber }] : []),
      ],
    });
    if (profile) {
      const existingGoal = (profile.careerGoal && typeof profile.careerGoal === 'object') ? { ...profile.careerGoal } : {};
      existingGoal.primaryGoal = 'Placement';
      profile.careerGoal = existingGoal;
      await profile.save();
    }

    // Notify student
    if (sub.studentId) {
      await createNotification({
        recipientId: sub.studentId,
        senderUser: req.user,
        type: 'announcement',
        title: 'Placement Permission Granted',
        message: 'The Placement Officer has approved your request to switch your career path to Campus Placement. You are now eligible to opt-in for upcoming placement drives.',
        link: '/placement',
      });
    }

    return res.status(200).json({
      success: true,
      message: `Permission granted for ${sub.name} to opt-in for placement.`,
      submission: sub,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// ==========================================
// 4B. PLACEMENT & INTERNSHIP OFFER LETTER FORM & SUBMISSIONS
// ==========================================

// @route   GET /api/placement/offer-letter/form
// @desc    Get active offer letter collection form
router.get('/offer-letter/form', async (req, res) => {
  try {
    let form = await PlacementOfferLetterForm.findOne({ isActive: true });
    if (!form) {
      form = await PlacementOfferLetterForm.create({
        title: 'Institutional Placement & Internship Offer Letter Collection Form',
        instructions: 'Submit your official offer letters for On-Campus / Off-Campus Full-Time Job Offers and Paid Internships. Upload the verified PDF/scanned copy of your offer letter. Once verified by the Placement Cell, your placement status will be updated to Placed in the institutional portal and recorded in all accreditation registries.',
        isActive: true,
        createdBy: req.user._id || req.user.id,
        deadline: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000), // 90 days default
        customFields: [],
        submissions: [],
      });
    }

    return res.status(200).json({
      success: true,
      form,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   PUT /api/placement/offer-letter/form
// @desc    Update offer letter form metadata & settings
router.put('/offer-letter/form', authorize('placement_officer', 'admin'), async (req, res) => {
  try {
    const { title, instructions, sampleDocumentUrl, deadline, isActive, customFields } = req.body;

    let form = await PlacementOfferLetterForm.findOne({ isActive: true });
    if (!form) {
      form = new PlacementOfferLetterForm({ createdBy: req.user._id || req.user.id });
    }

    if (title) form.title = title.trim();
    if (instructions) form.instructions = instructions.trim();
    if (sampleDocumentUrl !== undefined) form.sampleDocumentUrl = sampleDocumentUrl;
    if (deadline) form.deadline = new Date(deadline);
    if (isActive !== undefined) form.isActive = isActive;
    if (Array.isArray(customFields)) form.customFields = customFields;

    await form.save();

    await logSystemEvent({
      performedBy: req.user,
      action: 'UPDATE_OFFER_LETTER_FORM',
      details: `Placement Officer updated Offer Letter Collection Form settings.`,
    });

    return res.status(200).json({
      success: true,
      message: 'Offer letter collection form settings updated successfully.',
      form,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   GET /api/placement/offer-letter/submissions
// @desc    Get all offer letter submissions with filtering
router.get('/offer-letter/submissions', async (req, res) => {
  try {
    const { department = 'all', status = 'all', search = '', offerType = 'all' } = req.query;

    const form = await PlacementOfferLetterForm.findOne({ isActive: true });
    if (!form) {
      return res.status(200).json({ success: true, count: 0, submissions: [] });
    }

    let submissions = Array.isArray(form.submissions) ? [...form.submissions] : [];

    if (department && department !== 'all') {
      submissions = submissions.filter((s) => (s.department || '').toLowerCase() === department.toLowerCase());
    }

    if (status && status !== 'all') {
      submissions = submissions.filter((s) => (s.status || '').toLowerCase() === status.toLowerCase());
    }

    if (offerType && offerType !== 'all') {
      submissions = submissions.filter((s) => (s.offerType || '').toLowerCase() === offerType.toLowerCase());
    }

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      submissions = submissions.filter(
        (s) =>
          (s.studentName || '').toLowerCase().includes(q) ||
          (s.rollNumber || '').toLowerCase().includes(q) ||
          (s.companyName || '').toLowerCase().includes(q) ||
          (s.jobRole || '').toLowerCase().includes(q)
      );
    }

    // Sort by submittedAt desc
    submissions.sort((a, b) => new Date(b.submittedAt || 0) - new Date(a.submittedAt || 0));

    return res.status(200).json({
      success: true,
      count: submissions.length,
      submissions,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   PUT /api/placement/offer-letter/submissions/:submissionId/verify
// @desc    Verify/Approve or Reject student's offer letter & mark as Placed in StudentProfile
router.put('/offer-letter/submissions/:submissionId/verify', authorize('placement_officer', 'placement_coordinator', 'admin'), async (req, res) => {
  try {
    const { status, remarks = '', verifiedRole, verifiedCTC } = req.body; // status: 'Verified & Placed' | 'Rejected'
    const { submissionId } = req.params;

    const form = await PlacementOfferLetterForm.findOne({ isActive: true });
    if (!form) {
      return res.status(404).json({ success: false, message: 'Offer letter form not found.' });
    }

    if (!Array.isArray(form.submissions)) {
      form.submissions = [];
    }

    const subIndex = form.submissions.findIndex((s) => String(s.id || s._id || s.submissionId) === String(submissionId));
    if (subIndex === -1) {
      return res.status(404).json({ success: false, message: 'Offer letter submission record not found.' });
    }

    const sub = form.submissions[subIndex];
    sub.status = status || 'Verified & Placed';
    sub.verificationRemarks = remarks;
    sub.verifiedBy = req.user.name;
    sub.verifiedAt = new Date();

    if (verifiedRole) sub.jobRole = verifiedRole;
    if (verifiedCTC) sub.packageCTC = verifiedCTC;

    // If verified, mark student as Placed in StudentProfile
    if (sub.status === 'Verified & Placed') {
      const studentId = sub.studentId;
      const profile = await StudentProfile.findOne({
        $or: [
          { userId: studentId },
          { rollNumber: sub.rollNumber },
          { email: sub.email }
        ]
      });

      if (profile) {
        const ctcNum = parseFloat(String(sub.packageCTC || '0').replace(/[^0-9.]/g, '')) || 0;
        profile.isPlaced = 'Yes';
        profile.placedCompany = sub.companyName;
        profile.salaryPackage = ctcNum;
        profile.jobRole = sub.jobRole;
        profile.placementType = sub.placementType || 'On-Campus';
        profile.placementStatus = {
          isPlaced: true,
          companyName: sub.companyName,
          packageCTC: ctcNum,
          jobRole: sub.jobRole,
          placementType: sub.placementType || 'On-Campus',
          offerType: sub.offerType || 'Full Time',
          verified: true,
          verifiedAt: new Date(),
        };

        if (!Array.isArray(profile.placementOffers)) {
          profile.placementOffers = [];
        }

        const existingOfferIdx = profile.placementOffers.findIndex(
          (o) => (o.companyName || '').toLowerCase() === (sub.companyName || '').toLowerCase()
        );

        const newOfferData = {
          companyName: sub.companyName,
          jobRole: sub.jobRole,
          packageCTC: ctcNum,
          placementType: sub.placementType || 'On-Campus',
          offerType: sub.offerType || 'Full Time',
          offerLetterUrl: sub.offerLetterUrl || '',
          stipend: sub.stipend || '',
          internshipDuration: sub.internshipDuration || '',
          dateOfOffer: sub.joiningDate ? new Date(sub.joiningDate) : new Date(),
          verified: true,
        };

        if (existingOfferIdx > -1) {
          profile.placementOffers[existingOfferIdx] = newOfferData;
        } else {
          profile.placementOffers.push(newOfferData);
        }

        await profile.save();
      }

      // Send congratulations notification to student
      await createNotification({
        recipientId: sub.studentId,
        senderUser: req.user,
        type: 'announcement',
        title: `🎉 Offer Letter Verified: ${sub.companyName}!`,
        message: `Your offer letter for ${sub.jobRole} at ${sub.companyName} (${sub.packageCTC || sub.stipend || ''}) has been verified and registered. You are officially marked as Placed!`,
      });
    } else if (sub.status === 'Rejected') {
      await createNotification({
        recipientId: sub.studentId,
        senderUser: req.user,
        type: 'warning',
        title: `Offer Letter Verification Update: ${sub.companyName}`,
        message: `Your offer letter submission for ${sub.companyName} requires attention: ${remarks || 'Please re-upload a clear copy of your formal appointment/offer letter.'}`,
      });
    }

    form.submissions[subIndex] = sub;
    await form.save();

    await logSystemEvent({
      performedBy: req.user,
      action: 'VERIFY_OFFER_LETTER',
      details: `${req.user.name} verified offer letter for ${sub.studentName} (${sub.rollNumber}) at ${sub.companyName} -> ${sub.status}`,
    });

    return res.status(200).json({
      success: true,
      message: `Offer letter for ${sub.studentName} marked as ${sub.status}.`,
      submission: sub,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// ==========================================
// 5. EXCEL EXPORTS (EXCEL 1, EXCEL 2, UNWILLINGNESS)
// ==========================================

// @route   GET /api/placement/drives/:id/export-excel
// @desc    EXCEL 1: Drive-specific Excel with Eligible/Opted Students & Round-Level Analysis Sheet
router.get('/drives/:id/export-excel', async (req, res) => {
  try {
    const drive = await DepartmentDrive.findById(req.params.id);
    if (!drive) {
      return res.status(404).json({ success: false, message: 'Drive not found.' });
    }

    // SHEET 1: Eligible & Opted Students
    const eligibleStudents = await StudentProfile.find({
      'careerGoal.primaryGoal': 'Placement',
      department: { $in: drive.eligibleDepartments || ['CSE'] },
      currentCGPA: { $gte: drive.minCGPA || 0 },
    }).sort({ rollNumber: 1 });

    const sheet1Data = eligibleStudents.map((st) => {
      const optRecord = drive.optIns.find((o) => o.studentId.toString() === st.userId.toString());
      const isOptedIn = optRecord && optRecord.status === 'Opted-In';
      const isOptedOut = optRecord && optRecord.status === 'Opted-Out';

      return {
        'Roll Number': st.rollNumber,
        'Student Name': st.name,
        'Department': st.department,
        'Section': st.section,
        'Email': st.email,
        'Current CGPA': st.currentCGPA,
        'Standing Arrears': st.standingArrearsCount,
        'History Arrears': st.historyArrearsCount,
        'Opt-in Status': isOptedIn ? 'Opted-In' : isOptedOut ? 'Opted-Out' : 'Not Responded',
        'Selected Roles': isOptedIn ? (optRecord.selectedRoles || []).join(', ') : '-',
        'Opted At': isOptedIn && optRecord.optedAt ? new Date(optRecord.optedAt).toLocaleString() : '-',
      };
    });

    // SHEET 2: Round-Level Analysis
    const sheet2Data = (drive.roundEvaluations || []).map((ev) => {
      const row = {
        'Roll Number': ev.rollNumber,
        'Student Name': ev.studentName,
        'Department': ev.department,
      };

      (drive.rounds || []).forEach((r) => {
        const found = (ev.rounds || []).find((rnd) => rnd.roundNumber === r.roundNumber);
        row[`Round ${r.roundNumber} (${r.roundName})`] = found ? found.status : 'Failed';
      });

      row['Final Status'] = ev.finalStatus || 'Not Placed';
      row['Offered Role'] = ev.placedRole || '-';
      row['Offered CTC'] = ev.placedCTC || '-';
      row['Absent Count'] = ev.absentCount || 0;

      return row;
    });

    // Generate Workbook
    const wb = xlsx.utils.book_new();
    const ws1 = xlsx.utils.json_to_sheet(sheet1Data);
    const ws2 = xlsx.utils.json_to_sheet(sheet2Data);

    xlsx.utils.book_append_sheet(wb, ws1, 'Eligible & Opted Students');
    xlsx.utils.book_append_sheet(wb, ws2, 'Round-Level Analysis');

    const buffer = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const sanitizedName = drive.companyName.replace(/[^a-zA-Z0-9_-]/g, '_');

    res.setHeader('Content-Disposition', `attachment; filename="${sanitizedName}_Drive_Rounds_Analysis.xlsx"`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return res.send(buffer);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   GET /api/placement/export-master-tracking
// @desc    EXCEL 2: Master Placement Tracking Excel with separate sheet per department
router.get('/export-master-tracking', async (req, res) => {
  try {
    const requestedDept = req.query.department;
    const isCoordinator = req.user.role === 'department_coordinator';

    // If Coordinator, restrict to their department only
    const targetDept = isCoordinator ? req.user.department : requestedDept;

    const allDrives = await DepartmentDrive.find({ driveScope: 'college_wide' }).sort({ createdAt: 1 });
    const policy = await PlacementPolicy.findOne({ batch: '2023-2027' });

    // Determine departments to include
    let departments = ['CSE', 'IT', 'ECE', 'EEE', 'MECH', 'CIVIL', 'AIDS'];
    if (targetDept && targetDept !== 'all') {
      departments = [targetDept];
    }

    const wb = xlsx.utils.book_new();

    for (const dept of departments) {
      const students = await StudentProfile.find({
        'careerGoal.primaryGoal': 'Placement',
        department: dept,
      }).sort({ rollNumber: 1 });

      if (students.length === 0 && targetDept && targetDept !== 'all') {
        // continue even if empty for explicit department
      }

      const rows = students.map((st) => {
        let totalEligibleDrives = 0;
        let totalOptedDrives = 0;
        let absentCount = 0;

        const row = {
          'Roll Number': st.rollNumber,
          'Student Name': st.name,
          'Email': st.email,
          'Department': st.department,
          'Current CGPA': st.currentCGPA,
          'Standing Arrears': st.standingArrearsCount,
        };

        // For each drive, compute status
        allDrives.forEach((drive) => {
          const colHeader = `${drive.companyName} (${drive.offerType || 'Full-Time'} - ${drive.roles && drive.roles[0] ? drive.roles[0].ctc : ''})`;

          // Check eligibility
          const deptEligible = (drive.eligibleDepartments || []).includes(dept);
          const cgpaEligible = st.currentCGPA >= (drive.minCGPA || 0);
          const arrearsEligible = drive.standingArrearsAllowed || st.standingArrearsCount === 0;
          const postPlacement = checkPostPlacementEligibility(st, drive, policy);

          const isEligible = deptEligible && cgpaEligible && arrearsEligible && postPlacement.eligible;

          if (isEligible) {
            totalEligibleDrives++;
            const optRecord = drive.optIns.find((o) => o.studentId.toString() === st.userId.toString());
            const ev = drive.roundEvaluations.find((e) => e.studentId.toString() === st.userId.toString());

            if (ev && ev.finalStatus === 'Placed') {
              row[colHeader] = 'Placed';
              totalOptedDrives++;
            } else if (ev && (ev.rounds || []).some((r) => r.status === 'Absent')) {
              row[colHeader] = 'Absent';
              totalOptedDrives++;
              absentCount++;
            } else if (optRecord && optRecord.status === 'Opted-In') {
              row[colHeader] = 'Opted-In';
              totalOptedDrives++;
            } else {
              row[colHeader] = 'Eligible - Not Opted';
            }
          } else {
            // Not eligible or removed due to post placement policy
            row[colHeader] = '-';
          }
        });

        row['Total Eligible Drives'] = totalEligibleDrives;
        row['Total Opted Drives'] = totalOptedDrives;
        row['Absent Count'] = absentCount;
        row['Final Placement Status'] = st.placementStatus && st.placementStatus.isPlaced ? 'Placed' : 'Unplaced';
        row['Placed Company'] = st.placementStatus && st.placementStatus.isPlaced ? st.placementStatus.companyName : '-';
        row['Placed Package (LPA)'] = st.placementStatus && st.placementStatus.isPlaced ? st.placementStatus.packageCTC : '-';

        return row;
      });

      const ws = xlsx.utils.json_to_sheet(rows.length > 0 ? rows : [{ 'Message': 'No placement-registered students in ' + dept }]);
      xlsx.utils.book_append_sheet(wb, ws, dept);
    }

    const buffer = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const filename = targetDept && targetDept !== 'all' ? `${targetDept}_Placement_Tracking.xlsx` : 'Master_Placement_Tracking_All_Departments.xlsx';

    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return res.send(buffer);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   GET /api/placement/unwillingness/export-excel
// @desc    Export Unwillingness Submissions: Department-wise, separated by Higher Studies & Entrepreneurship, sorted by roll number
router.get('/unwillingness/export-excel', async (req, res) => {
  try {
    const isCoordinator = req.user.role === 'department_coordinator';
    const requestedDept = req.query.department;
    const targetDept = isCoordinator ? req.user.department : requestedDept;

    const form = await PlacementUnwillingness.findOne({ isActive: true });
    let submissions = form ? form.submissions || [] : [];

    if (targetDept && targetDept !== 'all') {
      submissions = submissions.filter((s) => s.department === targetDept);
    }

    const departments = targetDept && targetDept !== 'all'
      ? [targetDept]
      : Array.from(new Set(submissions.map((s) => s.department || 'General'))).sort();

    if (departments.length === 0) {
      departments.push('CSE');
    }

    const wb = xlsx.utils.book_new();

    departments.forEach((dept) => {
      const deptSubs = submissions.filter((s) => (s.department || 'General') === dept);

      // Separate into Higher Studies and Entrepreneurship
      const higherStudies = deptSubs
        .filter((s) => s.careerGoalChoice === 'Higher Studies')
        .sort((a, b) => (a.rollNumber || '').localeCompare(b.rollNumber || ''));

      const entrepreneurship = deptSubs
        .filter((s) => s.careerGoalChoice === 'Entrepreneurship')
        .sort((a, b) => (a.rollNumber || '').localeCompare(b.rollNumber || ''));

      const combinedRows = [];

      // Higher Studies Section
      combinedRows.push({ 'Section': '=== HIGHER STUDIES ASPIRANTS ===' });
      higherStudies.forEach((hs) => {
        combinedRows.push({
          'Roll Number': hs.rollNumber,
          'Student Name': hs.name,
          'Email': hs.email,
          'Target Degree': hs.higherStudiesDetails ? hs.higherStudiesDetails.targetDegree : '',
          'Specialization': hs.higherStudiesDetails ? hs.higherStudiesDetails.specialization : '',
          'Country Preference': hs.higherStudiesDetails ? hs.higherStudiesDetails.countryPreference : '',
          'Planned Exam': hs.higherStudiesDetails ? hs.higherStudiesDetails.entranceExam : '',
          'Reason': hs.reasonForUnwillingness,
          'Status': hs.isLocked ? 'Locked (Unwilling)' : 'Unlocked',
          'Submitted At': new Date(hs.submittedAt).toLocaleDateString(),
        });
      });

      // Space
      combinedRows.push({});

      // Entrepreneurship Section
      combinedRows.push({ 'Section': '=== ENTREPRENEURSHIP / STARTUP ASPIRANTS ===' });
      entrepreneurship.forEach((ent) => {
        combinedRows.push({
          'Roll Number': ent.rollNumber,
          'Student Name': ent.name,
          'Email': ent.email,
          'Startup / Venture': ent.entrepreneurshipDetails ? ent.entrepreneurshipDetails.startupName : '',
          'Industry / Domain': ent.entrepreneurshipDetails ? ent.entrepreneurshipDetails.industry : '',
          'Current Stage': ent.entrepreneurshipDetails ? ent.entrepreneurshipDetails.currentStage : '',
          'Summary': ent.entrepreneurshipDetails ? ent.entrepreneurshipDetails.summary : '',
          'Reason': ent.reasonForUnwillingness,
          'Status': ent.isLocked ? 'Locked (Unwilling)' : 'Unlocked',
          'Submitted At': new Date(ent.submittedAt).toLocaleDateString(),
        });
      });

      const ws = xlsx.utils.json_to_sheet(combinedRows);
      const sheetTitle = (dept.substring(0, 28) || 'Dept') + '_Unwilling';
      xlsx.utils.book_append_sheet(wb, ws, sheetTitle);
    });

    const buffer = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const filename = targetDept && targetDept !== 'all' ? `${targetDept}_Unwillingness_Report.xlsx` : 'Placement_Unwillingness_Undertakings.xlsx';

    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return res.send(buffer);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// ==========================================
// 6. 3-CHANNEL COMMUNICATION HUB
// ==========================================

// @route   GET /api/placement/communication/messages
// @desc    Get messages filtered by channel (general, drive_announcements, drive_queries)
router.get('/communication/messages', async (req, res) => {
  try {
    const { channel = 'general', driveId } = req.query;

    const query = { channel };
    if (driveId) query.driveId = driveId;

    const messages = await CommunicationMessage.find(query)
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      channel,
      count: messages.length,
      messages,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   POST /api/placement/communication/messages
// @desc    Post message in one of the 3 channels
router.post('/communication/messages', async (req, res) => {
  try {
    const { channel = 'general', driveId, subject, content, priority = 'Normal', targetGroup = 'all_students' } = req.body;

    if (!subject || !content) {
      return res.status(400).json({ success: false, message: 'subject and content are required.' });
    }

    // Enforcement: Channel 2 (drive_announcements) is READ-ONLY for students
    if (channel === 'drive_announcements' && req.user.role === 'student') {
      return res.status(403).json({
        success: false,
        message: 'Drive Announcements channel is read-only for students. Please post in Channel 3 (Drive Queries) for questions.',
      });
    }

    const message = new CommunicationMessage({
      sender: {
        userId: req.user._id,
        name: req.user.name,
        email: req.user.email,
        role: req.user.role,
      },
      department: req.user.department || 'Placement Cell',
      channel,
      driveId: driveId || null,
      isReadOnly: channel === 'drive_announcements',
      subject: subject.trim(),
      content: content.trim(),
      priority,
      targetGroup,
      messageType: channel === 'drive_announcements' ? 'announcement' : channel === 'drive_queries' ? 'enquiry' : 'message',
    });

    await message.save();

    return res.status(201).json({
      success: true,
      message: 'Message posted successfully to channel.',
      communicationMessage: message,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   POST /api/placement/communication/messages/:id/reply
// @desc    Post reply to a message thread (e.g. answering a drive query)
router.post('/communication/messages/:id/reply', async (req, res) => {
  try {
    const { content } = req.body;
    if (!content || !content.trim()) {
      return res.status(400).json({ success: false, message: 'Reply content cannot be empty.' });
    }

    const thread = await CommunicationMessage.findById(req.params.id);
    if (!thread) {
      return res.status(404).json({ success: false, message: 'Thread not found.' });
    }

    if (thread.isReadOnly && req.user.role === 'student') {
      return res.status(403).json({ success: false, message: 'This announcement channel is read-only for students.' });
    }

    thread.replies.push({
      senderId: req.user._id,
      senderName: req.user.name,
      senderRole: req.user.role,
      content: content.trim(),
      sentAt: new Date(),
    });

    await thread.save();

    // Notify thread creator if replied by someone else
    if (thread.sender.userId && thread.sender.userId.toString() !== req.user._id.toString()) {
      await createNotification({
        recipientId: thread.sender.userId,
        senderUser: req.user,
        type: 'message_reply',
        title: `Reply on: ${thread.subject}`,
        message: `${req.user.name}: ${content.substring(0, 80)}...`,
        relatedId: thread._id,
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Reply posted successfully.',
      thread,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
