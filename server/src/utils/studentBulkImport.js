const xlsx = require('xlsx');
const bcrypt = require('bcryptjs');
const prisma = require('../prisma');
const { computeProfileCompleteness } = require('../models');
const { getCanonicalDepartment } = require('./departments');
const { DEFAULT_STUDENT_TEMP_PASSWORD } = require('./mailer');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PLACEHOLDER_VALUES = new Set(['', 'na', 'n/a', 'nil', 'nill', 'none', 'null', '-', '--', '---', 'not applicable', 'nothing', 'anonymous', 'zero']);

const COLUMN_ALIASES = {
  name: ['student name', 'name', 'full name', 'student full name'],
  email: ['college email id', 'college email', 'institutional email', 'official email', 'email id', 'email address', 'email', 'mail'],
  rollNumber: ['roll number', 'roll no', 'rollno', 'roll'],
  registerNumber: ['register number', 'register no', 'reg number', 'reg no', 'registration number', 'regno'],
  department: ['department', 'dept', 'branch'],
  section: ['section', 'sec'],
  batch: ['batch', 'academic batch', 'year of study', 'study year', 'year'],
  studentCategory: ['category', 'student category', 'accommodation', 'hostel day scholar'],
  hostelName: ['hostel name', 'hostel'],
  mobileNumber: ['mobile number', 'phone number', 'phone', 'mobile', 'contact number', 'contact', 'phone no', 'mobile no'],
  personalEmail: ['personal email', 'alternate email', 'personal mail'],
  gender: ['gender', 'sex'],
  dob: ['dob', 'date of birth', 'birth date'],
  residentialAddress: ['residential address', 'address', 'permanent address'],
  distanceFromCollege: ['distance from college', 'distance to college', 'distance'],
  currentCGPA: ['current cgpa number required', 'current cgpa', 'cgpa', 'overall cgpa'],
  standingArrearsCount: ['current active arrears', 'standing arrears', 'active arrears', 'current arrears', 'arrears'],
  historyArrearsCount: ['current history of arrears', 'history of arrears', 'history arrears', 'total arrears'],
  clearedArrearsCount: ['cleared arrears'],
  skills: [
    'skills',
    'technical skills',
    'programming languages',
    'skill set',
    'which skills would you like to upskill for upcoming placement drives',
  ],
  trainingRequested: [
    'any additional skills or training you would like the placement cell to organize',
    'additional skills',
    'training requested',
  ],
  domainInterest: ['preferred domain job', 'preferred domain', 'domain interest', 'domain', 'area of interest', 'technical domain'],
  careerGoal: [
    'which career path are you choosing after graduation choice required',
    'which career path are you choosing after graduation',
    'career path',
    'career goal',
    'primary career goal',
    'goal',
  ],
  resumeUrl: ['resume upload file upload pdf only', 'resume upload', 'resume url', 'resume link', 'resume'],
  githubProfile: ['github profile link', 'github profile', 'github link', 'github'],
  linkedinProfile: ['linkedin profile link', 'linkedin profile', 'linkedin link', 'linkedin'],
  portfolioUrl: ['portfolio website optional', 'portfolio website', 'portfolio link', 'portfolio'],
  achievementsCertifications: [
    'achivement internships certification publication',
    'achievement internships certification publication',
    'achievements internships certifications',
    'certifications',
    'achievements',
  ],
  projectLinks: ['project repository project links', 'project repository', 'project links', 'projects'],
  mentorEmail: ['mentor email', 'assigned mentor email', 'faculty mentor email'],
};

const FUZZY_PREFIX_RULES = [
  ['careerGoal', ['which career path', 'career path']],
  ['currentCGPA', ['current cgpa']],
  ['historyArrearsCount', ['history of arrears']],
  ['standingArrearsCount', ['active arrears', 'standing arrears']],
  ['domainInterest', ['preferred domain']],
  ['resumeUrl', ['resume upload']],
  ['githubProfile', ['github profile']],
  ['linkedinProfile', ['linkedin profile']],
  ['portfolioUrl', ['portfolio website']],
  ['achievementsCertifications', ['achivement', 'achievement', 'certification publication']],
  ['projectLinks', ['project repository', 'project links']],
  ['skills', ['which skills would you like to upskill']],
  ['trainingRequested', ['any additional skills or training']],
];

function normalizeHeader(header) {
  return String(header || '')
    .replace(/\u00a0/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function buildHeaderLookup(rawHeaders = []) {
  const normalizedToRaw = new Map();
  const normalizedList = [];
  rawHeaders.forEach((raw) => {
    const norm = normalizeHeader(raw);
    if (norm && !normalizedToRaw.has(norm)) {
      normalizedToRaw.set(norm, raw);
      normalizedList.push({ norm, raw });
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

  for (const [field, prefixes] of FUZZY_PREFIX_RULES) {
    if (fieldToRawKey[field]) continue;
    const match = normalizedList.find((item) => prefixes.some((p) => item.norm.includes(p)));
    if (match) {
      fieldToRawKey[field] = match.raw;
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
  return String(getRawCell(row, fieldToRawKey, field)).replace(/\u00a0/g, ' ').trim();
}

function cleanOptionalText(val) {
  const trimmed = String(val || '').replace(/\u00a0/g, ' ').trim();
  if (PLACEHOLDER_VALUES.has(trimmed.toLowerCase())) return '';
  return trimmed;
}

function isRowCompletelyEmpty(row) {
  return Object.values(row).every((val) => String(val === undefined || val === null ? '' : val).trim() === '');
}

function normalizeBatch(rawValue) {
  const val = cleanOptionalText(rawValue);
  if (!val) return '2023-2027';
  if (/^\d{4}\s*-\s*\d{4}$/.test(val)) {
    return val.replace(/\s+/g, '');
  }
  const lower = val.toLowerCase().replace(/\s+/g, ' ');
  if (/^(1|1st|i|first)(\s*year)?$/.test(lower)) return '2026-2030';
  if (/^(2|2nd|ii|second)(\s*year)?$/.test(lower)) return '2025-2029';
  if (/^(3|3rd|iii|third)(\s*year)?$/.test(lower)) return '2024-2028';
  if (/^(4|4th|iv|fourth|final)(\s*year)?$/.test(lower)) return '2023-2027';
  return '2023-2027';
}

function normalizeCategory(rawValue) {
  const val = cleanOptionalText(rawValue);
  if (!val) return 'Day Scholar';
  return val.toLowerCase().includes('hostel') ? 'Hosteller' : 'Day Scholar';
}

function normalizeCareerGoal(rawValue) {
  const val = cleanOptionalText(rawValue);
  if (!val) return 'Undecided';
  const lower = val.toLowerCase();
  if (lower.includes('place') || lower.includes('job') || lower.includes('campus') || lower.includes('work')) {
    return 'Placement';
  }
  if (
    lower.includes('higher') ||
    lower.includes('study') ||
    lower.includes('studies') ||
    lower.includes('mtech') ||
    lower.includes('m.tech') ||
    lower.includes('mba') ||
    lower.includes('ms') ||
    lower.includes('phd') ||
    lower.includes('abroad')
  ) {
    return 'Higher Studies';
  }
  if (lower.includes('entrepreneur') || lower.includes('startup') || lower.includes('business') || lower.includes('self')) {
    return 'Entrepreneurship';
  }
  return 'Undecided';
}

function parseOptionalCGPA(rawValue) {
  const val = cleanOptionalText(rawValue);
  if (!val) return 0;
  const match = val.match(/(\d+(?:\.\d+)?)/);
  if (!match) return 0;
  const num = parseFloat(match[1]);
  if (!Number.isFinite(num) || num < 0 || num > 10) return 0;
  return Number(num.toFixed(2));
}

function parseOptionalArrearsCount(rawValue) {
  const val = cleanOptionalText(rawValue);
  if (!val) return 0;
  const lower = val.toLowerCase();
  if (
    lower === 'no' ||
    lower === 'zero' ||
    lower === 'nill' ||
    lower.startsWith('no ') ||
    lower.includes('no history') ||
    lower.includes('no arrear')
  ) {
    return 0;
  }
  if (lower === 'yes') return 1;
  const match = val.match(/(\d+)/);
  if (!match) return 0;
  const num = parseInt(match[1], 10);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

function parseOptionalPhone(rawValue) {
  const val = cleanOptionalText(rawValue);
  if (!val) return '';
  const digits = val.replace(/[\s\-()]/g, '').replace(/^\+91/, '').replace(/^\+/, '');
  if (/^\d{10,15}$/.test(digits)) return digits;
  return val;
}

function parseOptionalEmail(rawValue) {
  const val = cleanOptionalText(rawValue).toLowerCase();
  if (!val) return '';
  return EMAIL_REGEX.test(val) ? val : '';
}

function parseExcelDateOptional(rawValue) {
  if (rawValue === '' || rawValue === undefined || rawValue === null) return null;
  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    const parsedCode = xlsx.SSF.parse_date_code(rawValue);
    if (parsedCode && parsedCode.y >= 1950 && parsedCode.y <= 2020) {
      return new Date(Date.UTC(parsedCode.y, parsedCode.m - 1, parsedCode.d));
    }
    return null;
  }
  const str = cleanOptionalText(rawValue);
  if (!str) return null;

  let dateObj = null;
  const dmyMatch = str.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const month = parseInt(dmyMatch[2], 10);
    const year = parseInt(dmyMatch[3], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const candidate = new Date(Date.UTC(year, month - 1, day));
      if (candidate.getUTCFullYear() === year && candidate.getUTCMonth() === month - 1 && candidate.getUTCDate() === day) {
        dateObj = candidate;
      }
    }
  } else {
    const parsed = new Date(str);
    if (!isNaN(parsed.getTime())) dateObj = parsed;
  }

  if (!dateObj || isNaN(dateObj.getTime())) return null;
  const yr = dateObj.getUTCFullYear();
  return yr >= 1950 && yr <= 2020 ? dateObj : null;
}

function parseSkills(rawValue) {
  const val = cleanOptionalText(rawValue);
  if (!val) return [];
  return val
    .split(/[,;\n|]/)
    .map((s) => s.trim())
    .filter((s) => s && !PLACEHOLDER_VALUES.has(s.toLowerCase()));
}

function parseListItems(rawValue) {
  const val = cleanOptionalText(rawValue);
  if (!val) return [];
  return val
    .split(/[;\n|]|,\s*(?=https?:\/\/)/i)
    .flatMap((part) => (part.includes('http') ? [part.trim()] : part.split(',').map((x) => x.trim())))
    .filter((item) => item && !PLACEHOLDER_VALUES.has(item.toLowerCase()));
}

function isLikelyUrl(val) {
  return /^https?:\/\//i.test(val) || /^www\./i.test(val);
}

/**
 * Parse, validate, and import students from an uploaded Excel/CSV buffer.
 * Mandatory fields per row: Name, College Email, Roll Number (or Register Number).
 * All other columns are optional and mapped directly to StudentProfile fields.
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

  if (!headerMatrix || headerMatrix.length === 0 || headerMatrix[0].every((c) => String(c || '').replace(/\u00a0/g, ' ').trim() === '')) {
    const err = new Error('The uploaded file is empty.');
    err.statusCode = 400;
    throw err;
  }

  const rawRows = xlsx.utils.sheet_to_json(sheet, { defval: '' });
  const rawHeaders =
    rawRows.length > 0
      ? Object.keys(rawRows[0])
      : headerMatrix[0].map((h) => String(h || '')).filter((h) => normalizeHeader(h) !== '');
  const fieldToRawKey = buildHeaderLookup(rawHeaders);

  const missingColumns = [];
  if (!fieldToRawKey.name) missingColumns.push('Name');
  if (!fieldToRawKey.email) missingColumns.push('College Email');
  if (!fieldToRawKey.rollNumber && !fieldToRawKey.registerNumber) {
    missingColumns.push('Roll No');
  }

  if (missingColumns.length > 0) {
    const err = new Error(`Missing mandatory column(s): ${missingColumns.join(', ')}.`);
    err.statusCode = 400;
    throw err;
  }

  const indexedRows = rawRows
    .map((row, idx) => ({ row, excelRowNum: idx + 2 }))
    .filter(({ row }) => !isRowCompletelyEmpty(row));

  if (indexedRows.length === 0) {
    const err = new Error('The uploaded Excel file contains no student records.');
    err.statusCode = 400;
    throw err;
  }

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
    const rawEmail = getTrimmedCell(row, fieldToRawKey, 'email').toLowerCase();
    const email = rawEmail === 'anonymous' ? '' : rawEmail;
    const rawRoll = getTrimmedCell(row, fieldToRawKey, 'rollNumber').toUpperCase();
    const rawRegister = getTrimmedCell(row, fieldToRawKey, 'registerNumber').toUpperCase();
    const rollNumber = rawRoll || rawRegister;
    const registerNumber = rawRegister;

    // 1. Only Name, College Email, and Roll Number are mandatory
    const missingFields = [];
    if (!name) missingFields.push('Name');
    if (!email) missingFields.push('College Email');
    if (!rollNumber) missingFields.push('Roll No');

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

    if (!EMAIL_REGEX.test(email)) {
      recordError({
        rowNum: excelRowNum,
        name,
        rollNumber,
        registerNumber,
        email,
        type: 'validation',
        reason: `Invalid college email format '${email}'.`,
      });
      continue;
    }

    // 2. Duplicate checks (in-file and database)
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
        reason: `Duplicate Roll No '${rollNumber}' (already present at row ${seenRolls.get(rollNumber)}).`,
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
        reason: `Roll No '${rollNumber}' already exists in database.`,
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

    seenEmails.set(email, excelRowNum);
    seenRolls.set(rollNumber, excelRowNum);
    if (registerNumber) seenRegisters.set(registerNumber, excelRowNum);

    // 3. Map all optional Excel fields directly (non-blocking, student fills remaining fields later)
    const rawDept = cleanOptionalText(getRawCell(row, fieldToRawKey, 'department')) || defaultDepartment || 'Computer Science and Engineering';
    const department = getCanonicalDepartment(rawDept);

    const sectionVal = cleanOptionalText(getRawCell(row, fieldToRawKey, 'section')).toUpperCase() || 'A';
    const batchVal = normalizeBatch(getRawCell(row, fieldToRawKey, 'batch'));
    const categoryVal = normalizeCategory(getRawCell(row, fieldToRawKey, 'studentCategory'));
    const mobileNumber = parseOptionalPhone(getRawCell(row, fieldToRawKey, 'mobileNumber'));
    const personalEmail = parseOptionalEmail(getRawCell(row, fieldToRawKey, 'personalEmail'));
    const gender = cleanOptionalText(getRawCell(row, fieldToRawKey, 'gender'));
    const hostelName = cleanOptionalText(getRawCell(row, fieldToRawKey, 'hostelName'));
    const residentialAddress = cleanOptionalText(getRawCell(row, fieldToRawKey, 'residentialAddress'));
    const dob = parseExcelDateOptional(getRawCell(row, fieldToRawKey, 'dob'));

    const rawDist = cleanOptionalText(getRawCell(row, fieldToRawKey, 'distanceFromCollege'));
    const parsedDist = rawDist ? Number(rawDist) : 0;
    const distanceFromCollege = Number.isFinite(parsedDist) && parsedDist >= 0 ? parsedDist : 0;

    const currentCGPA = parseOptionalCGPA(getRawCell(row, fieldToRawKey, 'currentCGPA'));
    const standingCount = parseOptionalArrearsCount(getRawCell(row, fieldToRawKey, 'standingArrearsCount'));
    const clearedCount = parseOptionalArrearsCount(getRawCell(row, fieldToRawKey, 'clearedArrearsCount'));
    const parsedHistory = parseOptionalArrearsCount(getRawCell(row, fieldToRawKey, 'historyArrearsCount'));
    const historyCount = Math.max(parsedHistory, standingCount + clearedCount);

    const careerGoalPrimary = normalizeCareerGoal(getRawCell(row, fieldToRawKey, 'careerGoal'));
    const domainInterest = cleanOptionalText(getRawCell(row, fieldToRawKey, 'domainInterest'));
    const resumeUrl = cleanOptionalText(getRawCell(row, fieldToRawKey, 'resumeUrl'));
    const githubProfile = cleanOptionalText(getRawCell(row, fieldToRawKey, 'githubProfile'));
    const linkedinProfile = cleanOptionalText(getRawCell(row, fieldToRawKey, 'linkedinProfile'));
    const portfolioUrl = cleanOptionalText(getRawCell(row, fieldToRawKey, 'portfolioUrl'));
    const trainingRequested = cleanOptionalText(getRawCell(row, fieldToRawKey, 'trainingRequested'));

    const skillsArray = parseSkills(getRawCell(row, fieldToRawKey, 'skills'));
    const achievementItems = parseListItems(getRawCell(row, fieldToRawKey, 'achievementsCertifications'));
    const projectItems = parseListItems(getRawCell(row, fieldToRawKey, 'projectLinks'));

    const certifications = achievementItems.map((item) => ({
      name: item,
      certificationType: 'Achievement / Certification',
      issuingOrganization: '',
      issueDate: '',
      credentialId: '',
      credentialUrl: isLikelyUrl(item) ? item : '',
    }));

    const projects = projectItems.map((item, idx) => ({
      title: isLikelyUrl(item) ? `Project ${idx + 1}` : item,
      domain: domainInterest || '',
      role: '',
      githubLink: isLikelyUrl(item) ? item : '',
      liveDemoUrl: '',
      description: isLikelyUrl(item) ? '' : item,
    }));

    const profileLinks = {
      ...(githubProfile ? { github: githubProfile } : {}),
      ...(linkedinProfile ? { linkedin: linkedinProfile } : {}),
      ...(portfolioUrl ? { portfolio: portfolioUrl } : {}),
    };

    const technicalProfile = {
      ...(domainInterest ? { domainInterest } : {}),
      ...(skillsArray.length > 0 ? { programmingLanguages: skillsArray, upskillInterests: skillsArray } : {}),
      ...(achievementItems.length > 0 ? { certifications: achievementItems } : {}),
      ...(projects.length > 0 ? { projects } : {}),
      ...(Object.keys(profileLinks).length > 0 ? { profileLinks } : {}),
      ...(portfolioUrl ? { portfolioUrl } : {}),
      ...(trainingRequested ? { trainingRequested } : {}),
    };

    const mentorEmail = parseOptionalEmail(getRawCell(row, fieldToRawKey, 'mentorEmail'));
    const resolvedMentorId = mentorEmail && mentorByEmail.has(mentorEmail) ? mentorByEmail.get(mentorEmail) : null;

    const resumeObj = resumeUrl
      ? {
          url: resumeUrl,
          originalName: decodeURIComponent(resumeUrl.split('/').pop().split('?')[0] || 'Resume.pdf'),
          uploadedAt: new Date().toISOString(),
        }
      : {};

    const selfEvaluation = trainingRequested ? { areasForImprovement: trainingRequested } : {};

    const profileData = {
      rollNumber,
      registerNumber,
      name,
      email,
      department,
      section: sectionVal,
      batch: batchVal,
      dob,
      gender,
      mobileNumber,
      personalEmail,
      residentialAddress,
      studentCategory: categoryVal,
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
      certifications,
      projects,
      resumeUrl,
      resume: resumeObj,
      selfEvaluation,
    };
    profileData.profileCompleteness = computeProfileCompleteness(profileData);

    // 4. Atomic DB transaction: create User + StudentProfile together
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
  normalizeCareerGoal,
  parseSkills,
};
