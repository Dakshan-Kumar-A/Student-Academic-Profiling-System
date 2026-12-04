const xlsx = require('xlsx');
const prisma = require('../prisma');
const { getCanonicalDepartment } = require('./departments');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PLACEHOLDER_VALUES = new Set(['', 'na', 'n/a', 'nil', 'none', 'null', '-', '--', '---', 'not applicable', 'nothing', 'anonymous', 'not yet confirmed']);

function normalizeHeader(header) {
  return String(header || '')
    .replace(/\u00a0/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function cleanText(val) {
  return String(val === undefined || val === null ? '' : val)
    .replace(/\u00a0/g, ' ')
    .trim();
}

function cleanOptional(val) {
  const t = cleanText(val);
  if (PLACEHOLDER_VALUES.has(t.toLowerCase())) return '';
  return t;
}

function isRowEmpty(rowArr) {
  return !Array.isArray(rowArr) || rowArr.every((c) => cleanText(c) === '');
}

function normalizePlacementMode(val) {
  const lower = cleanOptional(val).toLowerCase();
  if (!lower) return 'On-Campus';
  if (lower.includes('off')) return 'Off-Campus';
  if (lower.includes('on')) return 'On-Campus';
  return cleanOptional(val);
}

function normalizeOfferType(val) {
  const lower = cleanOptional(val).toLowerCase();
  if (!lower) return 'Job Offer';
  if (lower.includes('both') || (lower.includes('intern') && (lower.includes('ft') || lower.includes('full')))) {
    return 'Both';
  }
  if (lower.includes('intern')) return 'Internship';
  if (lower.includes('full') || lower.includes('fte') || lower.includes('job')) return 'Job Offer';
  return cleanOptional(val);
}

function parseCtcOrStipend(rawValue, offerType) {
  const str = cleanOptional(rawValue);
  if (!str) return { ctcLpa: 0, stipendText: '' };

  const lower = str.toLowerCase();
  // Normalize European/thousand-dot format like "50.000" -> "50000" when exactly 3 digits after dot
  const normalizedNumStr = /^\d{1,3}(\.\d{3})+$/.test(str.replace(/,/g, ''))
    ? str.replace(/[.,]/g, '')
    : str.replace(/,/g, '');

  const match = normalizedNumStr.match(/(\d+(?:\.\d+)?)/);
  if (!match) return { ctcLpa: 0, stipendText: str };

  const num = parseFloat(match[1]);
  if (!Number.isFinite(num) || num <= 0) return { ctcLpa: 0, stipendText: '' };

  const isInternshipOnly = offerType === 'Internship';

  if (lower.includes('lakh') || lower.includes('lac') || lower.includes('lpa')) {
    return { ctcLpa: Number(num.toFixed(2)), stipendText: isInternshipOnly ? str : '' };
  }

  if (isInternshipOnly) {
    // Internships typically list monthly stipend (e.g. 50000 or 25000 or 50.000)
    if (num >= 1000) {
      return { ctcLpa: 0, stipendText: `${Math.round(num)}/month` };
    }
    return { ctcLpa: Number(num.toFixed(2)), stipendText: str };
  }

  // Full-time / Both: values >= 10000 are annual INR (e.g. 360000 -> 3.6 LPA)
  if (num >= 10000) {
    return { ctcLpa: Number((num / 100000).toFixed(2)), stipendText: '' };
  }

  return { ctcLpa: Number(num.toFixed(2)), stipendText: '' };
}

function parseFlexibleDate(rawValue) {
  if (rawValue === '' || rawValue === undefined || rawValue === null) return null;
  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    const parsedCode = xlsx.SSF.parse_date_code(rawValue);
    if (parsedCode && parsedCode.y >= 2000 && parsedCode.y <= 2040) {
      return new Date(Date.UTC(parsedCode.y, parsedCode.m - 1, parsedCode.d)).toISOString();
    }
    return null;
  }
  const str = cleanOptional(rawValue);
  if (!str) return null;
  const parsed = new Date(str);
  return !isNaN(parsed.getTime()) ? parsed.toISOString() : str;
}

function isAffirmative(val) {
  const lower = cleanText(val).toLowerCase();
  return lower === 'yes' || lower === 'y' || lower === 'true' || lower === 'placed' || lower === '1';
}

function isNegative(val) {
  const lower = cleanText(val).toLowerCase();
  return lower === 'no' || lower === 'n' || lower === 'false' || lower === 'unplaced' || lower === '0';
}

/**
 * Identify student identifier columns, optional profile columns,
 * and sequential Offer blocks (Offer 1, Offer 2, ...) from any Excel header row.
 */
function analyzePlacementHeaders(headers) {
  const normHeaders = headers.map((h) => normalizeHeader(h));

  const findCol = (exactAliases, containsRules = []) => {
    for (const alias of exactAliases) {
      const idx = normHeaders.findIndex((h) => h === alias);
      if (idx !== -1) return idx;
    }
    for (const rule of containsRules) {
      const idx = normHeaders.findIndex((h) => rule(h));
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const rollCol = findCol(
    ['roll no', 'roll number', 'rollno', 'roll', 'register number', 'register no', 'reg no'],
    [(h) => h.includes('roll no') || h.includes('roll number') || h.includes('register no')]
  );

  // Prefer College Email over MS Forms respondent Email
  const collegeEmailCol = findCol(
    ['college email id', 'college email', 'institutional email', 'official email', 'email id', 'email address'],
    [(h) => h.includes('college email') || h.includes('institutional email')]
  );
  const fallbackEmailCol = findCol(['email', 'mail']);
  const nameCol = findCol(
    ['student name', 'name', 'full name', 'student full name'],
    [(h) => h === 'name' || h.includes('student name')]
  );
  const careerCol = findCol(
    ['career path', 'career goal', 'primary career goal'],
    [(h) => h.includes('career path') || h.includes('career goal') || h.includes('after graduation')]
  );
  const cgpaCol = findCol(['current cgpa', 'cgpa'], [(h) => h.includes('cgpa')]);
  const mobileCol = findCol(['mobile number', 'phone number', 'mobile', 'phone'], [(h) => h.includes('mobile') || h.includes('phone')]);
  const personalEmailCol = findCol(['personal email', 'alternate email'], [(h) => h.includes('personal email')]);
  const deptCol = findCol(['department', 'dept', 'branch']);
  const secCol = findCol(['section', 'sec']);

  // Classify offer-related columns left-to-right into Offer Blocks
  const classifyOfferColumn = (h) => {
    if (!h) return null;
    if (
      h === 'start time' ||
      h === 'completion time' ||
      h === 'last modified time' ||
      h === 'id' ||
      h.includes('preferred domain') ||
      h.includes('which career') ||
      h.includes('which skills') ||
      h.includes('additional skills') ||
      h.includes('passport') ||
      h.includes('photo')
    ) {
      return null;
    }

    if (
      h.includes('convert') ||
      h.includes('ppo') ||
      h.includes('full time conversion')
    ) {
      return 'convertedToFte';
    }
    if (
      (h.includes('company') && !h.includes('website') && !h.includes('email') && !h.includes('description')) ||
      h.includes('recruiter') ||
      h.includes('organization') ||
      h.includes('employer') ||
      h.includes('firm')
    ) {
      return 'companyName';
    }
    if (h.includes('location') || h.includes('city') || h.includes('work place') || h.includes('place of work')) {
      return 'jobLocation';
    }
    if (h.includes('role') || h.includes('designation') || h.includes('position') || h.includes('job title')) {
      return 'jobRole';
    }
    if (h.includes('placement mode') || h.includes('placement type') || h.includes('on off') || h.includes('on campus') || h.includes('off campus') || h.includes('drive type') || h === 'mode') {
      return 'placementType';
    }
    if (h.includes('offer letter')) {
      return 'offerLetterUrl';
    }
    if (h.includes('offer type') || h.includes('employment type') || h.includes('internship or full') || h.includes('full time or intern')) {
      return 'offerType';
    }
    if (h.includes('ctc') || h.includes('package') || h.includes('salary') || h.includes('lpa') || h.includes('compensation') || h.includes('stipend')) {
      return 'packageOrStipend';
    }
    if (h.includes('duration') || h.includes('months')) {
      return 'durationMonths';
    }
    if (h.includes('start date') || h.includes('joining date') || h.includes('from date')) {
      return 'startDate';
    }
    if (h.includes('end date') || h.includes('to date')) {
      return 'endDate';
    }
    if (
      h.includes('placed') ||
      h.includes('got offer') ||
      h.includes('another offer') ||
      h.includes('second offer') ||
      h.includes('third offer') ||
      h.includes('fourth offer') ||
      h.includes('additional offer') ||
      h.includes('offer received') ||
      h.includes('have you received') ||
      h === 'offer'
    ) {
      return 'statusFlag';
    }
    return null;
  };

  const offerBlocks = [];
  let currentBlock = {};

  for (let i = 0; i < normHeaders.length; i++) {
    const role = classifyOfferColumn(normHeaders[i]);
    if (!role) continue;

    // Start a new block when encountering statusFlag/companyName if currentBlock already has a companyName
    if (
      (role === 'statusFlag' && (currentBlock.statusFlag !== undefined || currentBlock.companyName !== undefined)) ||
      (role === 'companyName' && currentBlock.companyName !== undefined)
    ) {
      if (Object.keys(currentBlock).length > 0) {
        offerBlocks.push(currentBlock);
        currentBlock = {};
      }
    }

    if (role === 'packageOrStipend') {
      if (!Array.isArray(currentBlock.pkgCols)) currentBlock.pkgCols = [];
      currentBlock.pkgCols.push(i);
    } else if (currentBlock[role] === undefined) {
      currentBlock[role] = i;
    }
  }
  if (Object.keys(currentBlock).length > 0) {
    offerBlocks.push(currentBlock);
  }

  return {
    rollCol,
    collegeEmailCol,
    fallbackEmailCol,
    nameCol,
    careerCol,
    cgpaCol,
    mobileCol,
    personalEmailCol,
    deptCol,
    secCol,
    offerBlocks,
  };
}

/**
 * Fallback heuristic extraction for Microsoft Forms rows that contain positional offer data
 * even when some repeated MS Forms columns have generic/blank/auto-generated headers.
 */
function extractOffersFromRow(row, layout) {
  const offers = [];

  for (const block of layout.offerBlocks) {
    const flagVal = block.statusFlag !== undefined ? cleanText(row[block.statusFlag]) : '';
    const companyVal = block.companyName !== undefined ? cleanOptional(row[block.companyName]) : '';

    if (flagVal && isNegative(flagVal) && !companyVal) {
      continue;
    }
    if (!companyVal) {
      continue;
    }
    if (flagVal && isNegative(flagVal)) {
      // Explicit "No" for this offer block
      continue;
    }

    const jobLocation = block.jobLocation !== undefined ? cleanOptional(row[block.jobLocation]) : '';
    const jobRole = block.jobRole !== undefined ? cleanOptional(row[block.jobRole]) || 'Software Engineer' : 'Software Engineer';
    const placementType = block.placementType !== undefined ? normalizePlacementMode(row[block.placementType]) : 'On-Campus';
    const offerType = block.offerType !== undefined ? normalizeOfferType(row[block.offerType]) : 'Job Offer';
    const pkgCandidates = (block.pkgCols || [])
      .map((colIdx) => cleanOptional(row[colIdx]))
      .filter(Boolean);
    const rawPkg = pkgCandidates.length > 0 ? pkgCandidates[pkgCandidates.length - 1] : '';

    const { ctcLpa, stipendText } = parseCtcOrStipend(rawPkg, offerType);
    const durationRaw = block.durationMonths !== undefined ? cleanOptional(row[block.durationMonths]) : '';
    const durationMatch = durationRaw.match(/\d+/);
    const internshipDuration = durationMatch ? durationMatch[0] : durationRaw;

    const startDate = block.startDate !== undefined ? parseFlexibleDate(row[block.startDate]) : null;
    const endDate = block.endDate !== undefined ? parseFlexibleDate(row[block.endDate]) : null;
    const convertedVal = block.convertedToFte !== undefined ? cleanOptional(row[block.convertedToFte]) : '';
    const offerLetterUrl = block.offerLetterUrl !== undefined ? cleanOptional(row[block.offerLetterUrl]) : '';

    offers.push({
      companyName: companyVal,
      jobLocation,
      jobRole,
      packageCTC: ctcLpa,
      stipend: stipendText,
      internshipDuration,
      startDate,
      endDate,
      convertedToFte: isAffirmative(convertedVal),
      placementType,
      offerType,
      offerLetterUrl,
      dateOfOffer: new Date().toISOString(),
    });
  }

  return offers;
}

/**
 * Bulk match & mark students as Placed from an uploaded Excel/CSV file.
 * Preserves existing student fields while updating placement status and multi-offer records.
 */
async function processBulkPlacementUpload({ fileBuffer, originalName, performedByUser }) {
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

  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const matrix = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: '' });

  if (!matrix || matrix.length < 2 || isRowEmpty(matrix[0])) {
    const err = new Error('The uploaded Excel file is empty or contains no student rows.');
    err.statusCode = 400;
    throw err;
  }

  const headers = matrix[0].map((h) => cleanText(h));
  const layout = analyzePlacementHeaders(headers);

  if (layout.rollCol === -1 && layout.collegeEmailCol === -1 && layout.fallbackEmailCol === -1) {
    const err = new Error('Missing student identifier column: expected Roll No / Roll Number or College Email.');
    err.statusCode = 400;
    throw err;
  }

  if (layout.offerBlocks.length === 0 || layout.offerBlocks.every((b) => b.companyName === undefined)) {
    const err = new Error(
      'Missing placement company column (e.g. Company Name) in the uploaded Excel file. Note: If you are uploading student profile data (Name, Roll No, College Email, CGPA, Skills), please use Coordinator → Students & Mentors → Bulk Excel Import.'
    );
    err.statusCode = 400;
    throw err;
  }

  const dataRows = matrix
    .slice(1)
    .map((row, idx) => ({ row, rowNum: idx + 2 }))
    .filter(({ row }) => !isRowEmpty(row));

  if (dataRows.length === 0) {
    const err = new Error('The uploaded Excel file contains no non-empty student records.');
    err.statusCode = 400;
    throw err;
  }

  // Preload all StudentProfiles for fast in-memory matching by rollNumber, registerNumber, or email
  const allProfiles = await prisma.studentProfile.findMany();
  const byRoll = new Map();
  const byReg = new Map();
  const byEmail = new Map();

  allProfiles.forEach((p) => {
    if (p.rollNumber) byRoll.set(p.rollNumber.trim().toUpperCase(), p);
    if (p.registerNumber) byReg.set(p.registerNumber.trim().toUpperCase(), p);
    if (p.email) byEmail.set(p.email.trim().toLowerCase(), p);
  });

  const results = {
    totalRows: dataRows.length,
    placedCount: 0,
    offersRecordedCount: 0,
    unplacedSkippedCount: 0,
    failedCount: 0,
    updatedStudents: [],
    errors: [],
    notificationsToSend: [],
  };

  for (const { row, rowNum } of dataRows) {
    const rollNumber = layout.rollCol !== -1 ? cleanText(row[layout.rollCol]).toUpperCase() : '';
    const primaryEmail = layout.collegeEmailCol !== -1 ? cleanText(row[layout.collegeEmailCol]).toLowerCase() : '';
    const fallbackEmail =
      layout.fallbackEmailCol !== -1 ? cleanText(row[layout.fallbackEmailCol]).toLowerCase() : '';
    const candidateEmail =
      primaryEmail && primaryEmail !== 'anonymous'
        ? primaryEmail
        : fallbackEmail && fallbackEmail !== 'anonymous'
          ? fallbackEmail
          : '';
    const rowName = layout.nameCol !== -1 ? cleanText(row[layout.nameCol]) : '';

    if (!rollNumber && !candidateEmail) {
      results.failedCount++;
      results.errors.push({
        row: rowNum,
        rollNumber: '',
        email: '',
        name: rowName,
        reason: 'Missing Roll No and College Email to match student.',
      });
      continue;
    }

    const profile =
      (rollNumber && (byRoll.get(rollNumber) || byReg.get(rollNumber))) ||
      (candidateEmail && EMAIL_REGEX.test(candidateEmail) && byEmail.get(candidateEmail)) ||
      null;

    if (!profile) {
      results.failedCount++;
      results.errors.push({
        row: rowNum,
        rollNumber,
        email: candidateEmail,
        name: rowName,
        reason: `No existing student profile found matching Roll No '${rollNumber || '—'}' or Email '${candidateEmail || '—'}'.`,
      });
      continue;
    }

    const extractedOffers = extractOffersFromRow(row, layout);
    if (extractedOffers.length === 0) {
      results.unplacedSkippedCount++;
      continue;
    }

    // Merge offers with existing placementOffers on the profile (dedup by companyName)
    const mergedOffers = Array.isArray(profile.placementOffers) ? [...profile.placementOffers] : [];
    for (const offer of extractedOffers) {
      const idx = mergedOffers.findIndex(
        (o) => (o.companyName || '').trim().toLowerCase() === offer.companyName.trim().toLowerCase()
      );
      if (idx > -1) {
        mergedOffers[idx] = { ...mergedOffers[idx], ...offer };
      } else {
        mergedOffers.push(offer);
      }
    }

    // Choose headline placementStatus: prefer Full-Time/Both offer with highest CTC, else first/latest offer
    const sortedHeadlineCandidates = [...mergedOffers].sort((a, b) => {
      const aFt = a.offerType === 'Internship' ? 0 : 1;
      const bFt = b.offerType === 'Internship' ? 0 : 1;
      if (aFt !== bFt) return bFt - aFt;
      return (Number(b.packageCTC) || 0) - (Number(a.packageCTC) || 0);
    });
    const headline = sortedHeadlineCandidates[0];

    const updatedPlacementStatus = {
      ...(typeof profile.placementStatus === 'object' && profile.placementStatus ? profile.placementStatus : {}),
      isPlaced: true,
      placementType: headline.placementType || 'On-Campus',
      offerType: headline.offerType || 'Job Offer',
      companyName: headline.companyName,
      packageCTC: Number(headline.packageCTC) || 0,
      jobRole: headline.jobRole || 'Software Engineer',
      stipend: headline.stipend || '',
      jobLocation: headline.jobLocation || '',
      awaitingOfferLetter: !headline.offerLetterUrl,
      markedAt: new Date().toISOString(),
      source: 'bulk_placement_excel',
    };

    // Ensure student appears in Placement Aspirants if their careerGoal was Undecided or Excel states Placement
    const existingCG = typeof profile.careerGoal === 'object' && profile.careerGoal ? { ...profile.careerGoal } : {};
    const excelCareerRaw = layout.careerCol !== -1 ? cleanOptional(row[layout.careerCol]).toLowerCase() : '';
    if (!existingCG.primaryGoal || existingCG.primaryGoal === 'Undecided' || excelCareerRaw.includes('place')) {
      existingCG.primaryGoal = 'Placement';
    }

    // Optionally backfill empty contact/academic fields without overwriting existing non-empty values
    const extraUpdates = {};
    if (!profile.personalEmail && layout.personalEmailCol !== -1) {
      const pe = cleanOptional(row[layout.personalEmailCol]).toLowerCase();
      if (pe && EMAIL_REGEX.test(pe)) extraUpdates.personalEmail = pe;
    }
    if (!profile.mobileNumber && layout.mobileCol !== -1) {
      const mob = cleanOptional(row[layout.mobileCol]).replace(/[\s\-()]/g, '').replace(/^\+91/, '');
      if (/^\d{10,15}$/.test(mob)) extraUpdates.mobileNumber = mob;
    }
    if ((!profile.currentCGPA || profile.currentCGPA === 0) && layout.cgpaCol !== -1) {
      const cgpaMatch = cleanOptional(row[layout.cgpaCol]).match(/(\d+(?:\.\d+)?)/);
      if (cgpaMatch) {
        const cgpaVal = parseFloat(cgpaMatch[1]);
        if (Number.isFinite(cgpaVal) && cgpaVal > 0 && cgpaVal <= 10) {
          extraUpdates.currentCGPA = Number(cgpaVal.toFixed(2));
        }
      }
    }
    if (!profile.section && layout.secCol !== -1) {
      const sec = cleanOptional(row[layout.secCol]).toUpperCase();
      if (sec) extraUpdates.section = sec;
    }
    if (!profile.department && layout.deptCol !== -1) {
      const d = cleanOptional(row[layout.deptCol]);
      if (d) extraUpdates.department = getCanonicalDepartment(d);
    }

    try {
      const updated = await prisma.studentProfile.update({
        where: { id: profile.id },
        data: {
          placedCompany: headline.companyName,
          placedPackageLPA: Number(headline.packageCTC) || 0,
          placedRole: headline.jobRole || 'Software Engineer',
          placementMode: headline.placementType || 'On-Campus',
          placementStatus: updatedPlacementStatus,
          placementOffers: mergedOffers,
          careerGoal: existingCG,
          ...extraUpdates,
        },
      });

      // Keep local map fresh in case multiple rows reference the same student
      byRoll.set((updated.rollNumber || '').trim().toUpperCase(), updated);
      if (updated.email) byEmail.set(updated.email.trim().toLowerCase(), updated);

      results.placedCount++;
      results.offersRecordedCount += extractedOffers.length;
      results.updatedStudents.push({
        id: updated.id,
        rollNumber: updated.rollNumber,
        name: updated.name,
        companyName: headline.companyName,
        jobRole: headline.jobRole,
        packageCTC: headline.packageCTC,
        stipend: headline.stipend,
        offersCount: mergedOffers.length,
        offersSummary: extractedOffers
          .map((o) => `${o.companyName} (${o.offerType}${o.packageCTC ? ` - ${o.packageCTC} LPA` : o.stipend ? ` - ${o.stipend}` : ''})`)
          .join(', '),
      });

      if (updated.userId) {
        results.notificationsToSend.push({
          userId: updated.userId,
          companyName: headline.companyName,
          jobRole: headline.jobRole,
          packageText: headline.packageCTC ? `${headline.packageCTC} LPA` : headline.stipend || 'As per offer',
        });
      }
    } catch (err) {
      results.failedCount++;
      results.errors.push({
        row: rowNum,
        rollNumber: profile.rollNumber,
        email: profile.email,
        name: profile.name,
        reason: err.message || 'Failed to update placement record.',
      });
    }
  }

  return results;
}

module.exports = {
  processBulkPlacementUpload,
  analyzePlacementHeaders,
  parseCtcOrStipend,
};
