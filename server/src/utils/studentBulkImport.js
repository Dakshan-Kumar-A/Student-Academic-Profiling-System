const xlsx = require('xlsx');
const bcrypt = require('bcryptjs');
const prisma = require('../prisma');
const { computeProfileCompleteness } = require('../models');
const { getCanonicalDepartment } = require('./departments');
const { DEFAULT_STUDENT_TEMP_PASSWORD } = require('./mailer');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_CAREER_GOALS = {
  placement: 'Placement',
  'higher studies': 'Higher Studies',
  entrepreneurship: 'Entrepreneurship',
  undecided: 'Undecided',
};

const COLUMN_ALIASES = {
  name: ['student name', 'name', 'full name', 'student full name'],
  email: ['college email id', 'college email', 'institutional email', 'email id', 'email address', 'email', 'mail'],
  rollNumber: ['roll number', 'roll no', 'rollno', 'roll'],
  registerNumber: ['register number', 'register no', 'reg number', 'reg no', 'registration number', 'regno'],
  department: ['department', 'dept', 'branch'],
  section: ['section', 'sec'],
  batch: ['batch', 'academic batch', 'year of study', 'study year', 'year'],
  studentCategory: ['category', 'student category', 'accommodation', 'hostel day scholar'],
  hostelName: ['hostel name', 'hostel'],
  mobileNumber: ['phone number', 'phone', 'mobile number', 'mobile', 'contact number', 'contact', 'phone no', 'mobile no'],
  personalEmail: ['personal email', 'alternate email', 'personal mail'],
  gender: ['gender', 'sex'],
  dob: ['dob', 'date of birth', 'birth date'],
  residentialAddress: ['residential address', 'address', 'permanent address'],
  distanceFromCollege: ['distance from college', 'distance to college', 'distance'],
  currentCGPA: ['cgpa', 'current cgpa', 'overall cgpa'],
  standingArrearsCount: ['standing arrears', 'active arrears', 'current arrears', 'arrears'],
  historyArrearsCount: ['history arrears', 'history of arrears', 'total arrears'],
  clearedArrearsCount: ['cleared arrears'],
  skills: ['skills', 'technical skills', 'programming languages', 'skill set'],
  domainInterest: ['domain interest', 'domain', 'area of interest', 'technical domain'],
  careerGoal: ['career goal', 'primary career goal', 'goal'],
  mentorEmail: ['mentor email', 'assigned mentor email', 'faculty mentor email'],
};

function normalizeHeader(header) {
  return String(header || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function buildHeaderLookup(rawHeaders = []) {
  const normalizedToRaw = new Map();
  rawHeaders.forEach((raw) => {
    const norm = normalizeHeader(raw);
    if (norm && !normalizedToRaw.has(norm)) {
      normalizedToRaw.set(norm, raw);
    }
  });

  const fieldToRawKey = {};
  for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
    for (const alias of aliases) {
      if (normalizedToRaw.has(alias)) {
        fieldToRawKey[field] = normalizedToRaw.get(alias);
        break;
      }
    }
  }
  return fieldToRawKey;
}

function getRawCell(row, fieldToRawKey, field) {
  const key = fieldToRawKey[field];
  if (!key) return '';
  const val = row[key];
  return val === undefined || val === null ? '' : val;
}

function getTrimmedCell(row, fieldToRawKey, field) {
  return String(getRawCell(row, fieldToRawKey, field)).trim();
}

function isRowCompletelyEmpty(row) {
  return Object.values(row).every((val) => String(val === undefined || val === null ? '' : val).trim() === '');
}

function normalizeBatch(rawValue) {
  if (!rawValue) return { valid: true, value: '2023-2027' };
  const val = String(rawValue).trim();
  if (/^\d{4}\s*-\s*\d{4}$/.test(val)) {
    return { valid: true, value: val.replace(/\s+/g, '') };
  }

  const lower = val.toLowerCase().replace(/\s+/g, ' ');
  if (/^(1|1st|i|first)(\s*year)?$/.test(lower)) return { valid: true, value: '2026-2030' };
  if (/^(2|2nd|ii|second)(\s*year)?$/.test(lower)) return { valid: true, value: '2025-2029' };
  if (/^(3|3rd|iii|third)(\s*year)?$/.test(lower)) return { valid: true, value: '2024-2028' };
  if (/^(4|4th|iv|fourth|final)(\s*year)?$/.test(lower)) return { valid: true, value: '2023-2027' };

  return { valid: false, error: `Invalid Year of Study / Batch '${val}'. Use '1'-'4' or 'YYYY-YYYY' (e.g. 2023-2027).` };
}

function normalizeCategory(rawValue) {
  if (!rawValue) return { valid: true, value: 'Day Scholar' };
  const lower = String(rawValue).trim().toLowerCase();
  if (lower.includes('hostel')) return { valid: true, value: 'Hosteller' };
  if (lower.includes('day')) return { valid: true, value: 'Day Scholar' };
  return { valid: false, error: `Invalid Category '${rawValue}'. Must be 'Day Scholar' or 'Hosteller'.` };
}

function parseNonNegativeInt(rawValue, label) {
  if (rawValue === '' || rawValue === undefined || rawValue === null) {
    return { valid: true, value: 0 };
  }
  const str = String(rawValue).trim();
  if (!/^\d+$/.test(str)) {
    return { valid: false, error: `Invalid ${label} '${str}'. Must be a whole number >= 0.` };
  }
  return { valid: true, value: parseInt(str, 10) };
}

function parseExcelDate(rawValue) {
  if (rawValue === '' || rawValue === undefined || rawValue === null) {
    return { valid: true, value: null };
  }
  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    const parsedCode = xlsx.SSF.parse_date_code(rawValue);
    if (parsedCode && parsedCode.y >= 1950 && parsedCode.y <= 2020) {
      return { valid: true, value: new Date(Date.UTC(parsedCode.y, parsedCode.m - 1, parsedCode.d)) };
    }
    return { valid: false, error: `Invalid Date of Birth serial value '${rawValue}'.` };
  }

  const str = String(rawValue).trim();
  let dateObj = null;

  const dmyMatch = str.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const month = parseInt(dmyMatch[2], 10);
    const year = parseInt(dmyMatch[3], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      dateObj = new Date(Date.UTC(year, month - 1, day));
      if (dateObj.getUTCFullYear() !== year || dateObj.getUTCMonth() !== month - 1 || dateObj.getUTCDate() !== day) {
        dateObj = null;
      }
    }
  } else {
    const parsed = new Date(str);
    if (!isNaN(parsed.getTime())) {
      dateObj = parsed;
    }
  }

  if (!dateObj || isNaN(dateObj.getTime())) {
    return { valid: false, error: `Invalid Date of Birth '${str}'. Use YYYY-MM-DD or DD/MM/YYYY.` };
  }
  const yr = dateObj.getUTCFullYear();
  if (yr < 1950 || yr > 2020) {
    return { valid: false, error: `Date of Birth '${str}' year must be between 1950 and 2020.` };
  }
  return { valid: true, value: dateObj };
}

function parseSkills(rawValue) {
  if (!rawValue) return [];
  return String(rawValue)
    .split(/[,;|]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Parse, validate, and import students from an uploaded Excel/CSV buffer.
 * Uses per-student database transactions and the common student temp password (Kct@123).
 */
async function processBulkStudentImport({ fileBuffer, originalName, defaultDepartment }) {
  let workbook;
  try {
    workbook = xlsx.read(fileBuffer, { type: 'buffer' });
  } catch (readErr) {
    const err = new Error('Unable to read spreadsheet. Please upload a valid .xlsx, .xls, or .csv file.');
    err.statusCode = 400;
    throw err;
  }

  if (!workbook || !Array.isArray(workbook.SheetNames) || workbook.SheetNames.length === 0) {
    const err = new Error('The uploaded Excel file contains no worksheets.');
    err.statusCode = 400;
    throw err;
  }

  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const headerMatrix = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: '' });

  if (!headerMatrix || headerMatrix.length === 0 || headerMatrix[0].every((c) => String(c || '').trim() === '')) {
    const err = new Error('The uploaded file is empty.');
    err.statusCode = 400;
    throw err;
  }

  const rawHeaders = headerMatrix[0].map((h) => String(h || '').trim()).filter(Boolean);
  const fieldToRawKey = buildHeaderLookup(rawHeaders);

  const missingColumns = [];
  if (!fieldToRawKey.name) missingColumns.push('Student Name');
  if (!fieldToRawKey.email) missingColumns.push('College Email');
  if (!fieldToRawKey.rollNumber && !fieldToRawKey.registerNumber) {
    missingColumns.push('Roll Number (or Register Number)');
  }

  if (missingColumns.length > 0) {
    const err = new Error(`Missing mandatory column(s): ${missingColumns.join(', ')}.`);
    err.statusCode = 400;
    throw err;
  }

  const rawRows = xlsx.utils.sheet_to_json(sheet, { defval: '' });
  const indexedRows = rawRows
    .map((row, idx) => ({ row, excelRowNum: idx + 2 }))
    .filter(({ row }) => !isRowCompletelyEmpty(row));

  if (indexedRows.length === 0) {
    const err = new Error('The uploaded Excel file contains no student records.');
    err.statusCode = 400;
    throw err;
  }

  // Preload existing identifiers & mentors for fast duplicate/reference validation
  const [existingUsers, existingProfiles, existingMentors] = await Promise.all([
    prisma.user.findMany({ select: { email: true, rollNumber: true } }),
    prisma.studentProfile.findMany({ select: { email: true, rollNumber: true, registerNumber: true } }),
    prisma.user.findMany({ where: { role: 'mentor' }, select: { id: true, email: true } }),
  ]);

  const dbEmails = new Set();
  const dbRollNumbers = new Set();
  const dbRegisterNumbers = new Set();

  existingUsers.forEach((u) => {
    if (u.email) dbEmails.add(u.email.toLowerCase().trim());
    if (u.rollNumber) dbRollNumbers.add(u.rollNumber.trim().toUpperCase());
  });
  existingProfiles.forEach((p) => {
    if (p.email) dbEmails.add(p.email.toLowerCase().trim());
    if (p.rollNumber) dbRollNumbers.add(p.rollNumber.trim().toUpperCase());
    if (p.registerNumber) dbRegisterNumbers.add(p.registerNumber.trim().toUpperCase());
  });

  const mentorByEmail = new Map();
  existingMentors.forEach((m) => {
    if (m.email) mentorByEmail.set(m.email.toLowerCase().trim(), m.id);
  });

  const seenEmails = new Map();
  const seenRolls = new Map();
  const seenRegisters = new Map();

  const results = {
    totalRows: indexedRows.length,
    createdCount: 0,
    duplicateCount: 0,
    failedCount: 0,
    skippedCount: 0,
    createdStudents: [],
    errors: [],
    emailTargets: [],
  };

  const recordError = ({ rowNum, name, rollNumber, registerNumber, email, type, reason }) => {
    results.skippedCount++;
    if (type === 'duplicate') results.duplicateCount++;
    else results.failedCount++;

    results.errors.push({
      row: rowNum,
      name: name || '',
      rollNumber: rollNumber || '',
      registerNumber: registerNumber || '',
      email: email || '',
      type,
      reason,
    });
  };

  for (const { row, excelRowNum } of indexedRows) {
    const name = getTrimmedCell(row, fieldToRawKey, 'name');
    const email = getTrimmedCell(row, fieldToRawKey, 'email').toLowerCase();
    const rawRoll = getTrimmedCell(row, fieldToRawKey, 'rollNumber').toUpperCase();
    const rawRegister = getTrimmedCell(row, fieldToRawKey, 'registerNumber').toUpperCase();
    const rollNumber = rawRoll || rawRegister;
    const registerNumber = rawRegister;

    // 1. Mandatory row values
    const missingFields = [];
    if (!name) missingFields.push('Student Name');
    if (!email) missingFields.push('College Email');
    if (!rollNumber) missingFields.push('Roll Number / Register Number');

    if (missingFields.length > 0) {
      recordError({
        rowNum: excelRowNum,
        name,
        rollNumber,
        registerNumber,
        email,
        type: 'validation',
        reason: `Missing mandatory field(s): ${missingFields.join(', ')}.`,
      });
      continue;
    }

    // 2. Email format
    if (!EMAIL_REGEX.test(email)) {
      recordError({
        rowNum: excelRowNum,
        name,
        rollNumber,
        registerNumber,
        email,
        type: 'validation',
        reason: `Invalid email format '${email}'.`,
      });
      continue;
    }

    // 3. In-file & DB duplicate checks
    if (seenEmails.has(email)) {
      recordError({
        rowNum: excelRowNum,
        name,
        rollNumber,
        registerNumber,
        email,
        type: 'duplicate',
        reason: `Duplicate email '${email}' (already present at row ${seenEmails.get(email)}).`,
      });
      continue;
    }
    if (dbEmails.has(email)) {
      recordError({
        rowNum: excelRowNum,
        name,
        rollNumber,
        registerNumber,
        email,
        type: 'duplicate',
        reason: `Email '${email}' already exists in database.`,
      });
      continue;
    }

    if (seenRolls.has(rollNumber)) {
      recordError({
        rowNum: excelRowNum,
        name,
        rollNumber,
        registerNumber,
        email,
        type: 'duplicate',
        reason: `Duplicate Roll/Register Number '${rollNumber}' (already present at row ${seenRolls.get(rollNumber)}).`,
      });
      continue;
    }
    if (dbRollNumbers.has(rollNumber)) {
      recordError({
        rowNum: excelRowNum,
        name,
        rollNumber,
        registerNumber,
        email,
        type: 'duplicate',
        reason: `Roll Number '${rollNumber}' already exists in database.`,
      });
      continue;
    }

    if (registerNumber && seenRegisters.has(registerNumber)) {
      recordError({
        rowNum: excelRowNum,
        name,
        rollNumber,
        registerNumber,
        email,
        type: 'duplicate',
        reason: `Duplicate Register Number '${registerNumber}' (already present at row ${seenRegisters.get(registerNumber)}).`,
      });
      continue;
    }
    if (registerNumber && dbRegisterNumbers.has(registerNumber)) {
      recordError({
        rowNum: excelRowNum,
        name,
        rollNumber,
        registerNumber,
        email,
        type: 'duplicate',
        reason: `Register Number '${registerNumber}' already exists in database.`,
      });
      continue;
    }

    // Reserve identifiers for subsequent rows in this upload
    seenEmails.set(email, excelRowNum);
    seenRolls.set(rollNumber, excelRowNum);
    if (registerNumber) seenRegisters.set(registerNumber, excelRowNum);

    // 4. Optional fields & format validation
    const rowValidationErrors = [];

    const rawDept = getTrimmedCell(row, fieldToRawKey, 'department') || defaultDepartment;
    const department = getCanonicalDepartment(rawDept);
    if (!department) {
      rowValidationErrors.push('Department is missing.');
    }

    const section = (getTrimmedCell(row, fieldToRawKey, 'section') || 'A').toUpperCase();
    const batchRes = normalizeBatch(getTrimmedCell(row, fieldToRawKey, 'batch'));
    if (!batchRes.valid) rowValidationErrors.push(batchRes.error);

    const catRes = normalizeCategory(getTrimmedCell(row, fieldToRawKey, 'studentCategory'));
    if (!catRes.valid) rowValidationErrors.push(catRes.error);

    const rawPhone = getTrimmedCell(row, fieldToRawKey, 'mobileNumber');
    let mobileNumber = '';
    if (rawPhone) {
      const digits = rawPhone.replace(/[\s\-()]/g, '').replace(/^\+91/, '').replace(/^\+/, '');
      if (!/^\d{10,15}$/.test(digits)) {
        rowValidationErrors.push(`Invalid Phone Number '${rawPhone}'. Must contain 10-15 digits.`);
      } else {
        mobileNumber = digits;
      }
    }

    const personalEmail = getTrimmedCell(row, fieldToRawKey, 'personalEmail').toLowerCase();
    if (personalEmail && !EMAIL_REGEX.test(personalEmail)) {
      rowValidationErrors.push(`Invalid Personal Email '${personalEmail}'.`);
    }

    const rawCgpa = getTrimmedCell(row, fieldToRawKey, 'currentCGPA');
    let currentCGPA = 0;
    if (rawCgpa !== '') {
      const parsedCgpa = Number(rawCgpa);
      if (!Number.isFinite(parsedCgpa) || parsedCgpa < 0 || parsedCgpa > 10) {
        rowValidationErrors.push(`Invalid CGPA '${rawCgpa}'. Must be a number between 0 and 10.`);
      } else {
        currentCGPA = Number(parsedCgpa.toFixed(2));
      }
    }

    const standingRes = parseNonNegativeInt(getTrimmedCell(row, fieldToRawKey, 'standingArrearsCount'), 'Standing Arrears');
    if (!standingRes.valid) rowValidationErrors.push(standingRes.error);

    const historyRes = parseNonNegativeInt(getTrimmedCell(row, fieldToRawKey, 'historyArrearsCount'), 'History Arrears');
    if (!historyRes.valid) rowValidationErrors.push(historyRes.error);

    const clearedRes = parseNonNegativeInt(getTrimmedCell(row, fieldToRawKey, 'clearedArrearsCount'), 'Cleared Arrears');
    if (!clearedRes.valid) rowValidationErrors.push(clearedRes.error);

    const rawDist = getTrimmedCell(row, fieldToRawKey, 'distanceFromCollege');
    let distanceFromCollege = 0;
    if (rawDist !== '') {
      const parsedDist = Number(rawDist);
      if (!Number.isFinite(parsedDist) || parsedDist < 0) {
        rowValidationErrors.push(`Invalid Distance '${rawDist}'. Must be a non-negative number.`);
      } else {
        distanceFromCollege = parsedDist;
      }
    }

    const dobRes = parseExcelDate(getRawCell(row, fieldToRawKey, 'dob'));
    if (!dobRes.valid) rowValidationErrors.push(dobRes.error);

    const rawGoal = getTrimmedCell(row, fieldToRawKey, 'careerGoal');
    let careerGoalPrimary = 'Undecided';
    if (rawGoal) {
      const mappedGoal = VALID_CAREER_GOALS[rawGoal.toLowerCase()];
      if (!mappedGoal) {
        rowValidationErrors.push(`Invalid Career Goal '${rawGoal}'. Use Placement, Higher Studies, Entrepreneurship, or Undecided.`);
      } else {
        careerGoalPrimary = mappedGoal;
      }
    }

    const mentorEmail = getTrimmedCell(row, fieldToRawKey, 'mentorEmail').toLowerCase();
    let resolvedMentorId = null;
    if (mentorEmail) {
      if (!mentorByEmail.has(mentorEmail)) {
        rowValidationErrors.push(`Mentor with email '${mentorEmail}' not found.`);
      } else {
        resolvedMentorId = mentorByEmail.get(mentorEmail);
      }
    }

    if (rowValidationErrors.length > 0) {
      recordError({
        rowNum: excelRowNum,
        name,
        rollNumber,
        registerNumber,
        email,
        type: 'validation',
        reason: rowValidationErrors.join(' '),
      });
      continue;
    }

    const gender = getTrimmedCell(row, fieldToRawKey, 'gender');
    const hostelName = getTrimmedCell(row, fieldToRawKey, 'hostelName');
    const residentialAddress = getTrimmedCell(row, fieldToRawKey, 'residentialAddress');
    const domainInterest = getTrimmedCell(row, fieldToRawKey, 'domainInterest');
    const skillsArray = parseSkills(getTrimmedCell(row, fieldToRawKey, 'skills'));

    const technicalProfile = {
      ...(domainInterest ? { domainInterest } : {}),
      ...(skillsArray.length > 0 ? { programmingLanguages: skillsArray } : {}),
    };

    const standingCount = standingRes.value;
    const clearedCount = clearedRes.value;
    const historyCount = Math.max(historyRes.value, standingCount + clearedCount);

    const profileData = {
      rollNumber,
      registerNumber,
      name,
      email,
      department,
      section,
      batch: batchRes.value,
      dob: dobRes.value,
      gender,
      mobileNumber,
      personalEmail,
      residentialAddress,
      studentCategory: catRes.value,
      hostelName,
      distanceFromCollege,
      mentorId: resolvedMentorId,
      currentCGPA,
      totalStandingArrears: standingCount,
      standingArrearsCount: standingCount,
      totalHistoryArrears: historyCount,
      historyArrearsCount: historyCount,
      clearedArrearsCount: clearedCount,
      placementStatus: {
        isPlaced: false,
        placementType: 'None',
        companyName: '',
        packageCTC: 0,
        jobRole: '',
      },
      careerGoal: {
        primaryGoal: careerGoalPrimary,
      },
      technicalProfile,
      technicalSkills: skillsArray,
      skills: skillsArray,
    };
    profileData.profileCompleteness = computeProfileCompleteness(profileData);

    // 5. Atomic DB transaction: create User + StudentProfile together
    try {
      const tempPassword = DEFAULT_STUDENT_TEMP_PASSWORD;
      const salt = await bcrypt.genSalt(10);
      const hashedPassword = await bcrypt.hash(tempPassword, salt);
      const codeHash = await bcrypt.hash(tempPassword, salt);
      const now = new Date();
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

      const { createdUser, createdProfile } = await prisma.$transaction(async (tx) => {
        const createdUser = await tx.user.create({
          data: {
            name,
            email,
            password: hashedPassword,
            role: 'student',
            rollNumber,
            department,
            mentorId: resolvedMentorId,
            status: 'active',
            mustChangePassword: true,
            tempPassword: {
              codeHash,
              createdAt: now.toISOString(),
              expiresAt: expiresAt.toISOString(),
              isUsed: false,
              purpose: 'account_creation',
            },
          },
        });

        const createdProfile = await tx.studentProfile.create({
          data: {
            userId: createdUser.id,
            ...profileData,
          },
        });

        return { createdUser, createdProfile };
      });

      dbEmails.add(email);
      dbRollNumbers.add(rollNumber);
      if (registerNumber) dbRegisterNumbers.add(registerNumber);

      results.createdCount++;
      results.createdStudents.push({
        id: createdProfile.id,
        userId: createdUser.id,
        name: createdUser.name,
        rollNumber: createdUser.rollNumber,
        registerNumber: createdProfile.registerNumber || '',
        email: createdUser.email,
        department: createdUser.department,
        batch: createdProfile.batch,
        currentCGPA: createdProfile.currentCGPA,
      });
      results.emailTargets.push({
        toEmail: createdUser.email,
        recipientName: createdUser.name,
        tempPassword,
      });
    } catch (txErr) {
      const isUniqueViolation = txErr?.code === 'P2002';
      recordError({
        rowNum: excelRowNum,
        name,
        rollNumber,
        registerNumber,
        email,
        type: isUniqueViolation ? 'duplicate' : 'validation',
        reason: isUniqueViolation
          ? 'Duplicate email or roll number detected in database.'
          : txErr.message || 'Failed to create student record.',
      });
    }
  }

  return results;
}

module.exports = {
  processBulkStudentImport,
  normalizeBatch,
  normalizeCategory,
  parseExcelDate,
  parseSkills,
};
