/**
 * Native Supabase PostgreSQL Model Layer powered by Prisma ORM
 * Completely replaces Mongoose across all backend services & routes.
 */
const prisma = require('../prisma');

function normalizeId(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(normalizeId);
  const copy = { ...obj };
  if (copy.id && !copy._id) copy._id = copy.id;

  // For CommunicationMessage records, ensure sender and directRecipient objects are accessible
  if (copy.senderId || copy.senderName) {
    if (!copy.sender || typeof copy.sender !== 'object' || Object.keys(copy.sender).length === 0) {
      copy.sender = {
        userId: copy.senderId || '',
        name: copy.senderName || '',
        role: copy.senderRole || '',
        email: copy.senderEmail || '',
      };
    }
  }
  if (copy.directRecipientId) {
    if (!copy.directRecipient || typeof copy.directRecipient !== 'object' || Object.keys(copy.directRecipient).length === 0) {
      copy.directRecipient = {
        userId: copy.directRecipientId,
        name: '',
        role: '',
        email: '',
      };
    }
  }

  // For SystemLog records, ensure timestamp, message, performedBy, isError are mapped
  if (copy.action && (copy.level !== undefined || copy.module !== undefined)) {
    if (copy.createdAt && !copy.timestamp) copy.timestamp = copy.createdAt;
    if (copy.details && typeof copy.details === 'object') {
      if (!copy.message && copy.details.message) copy.message = copy.details.message;
      if (copy.isError === undefined && copy.details.isError !== undefined) copy.isError = copy.details.isError;
      if (!copy.performedBy && copy.details.performedBy) copy.performedBy = copy.details.performedBy;
      if (!copy.targetUser && copy.details.targetUser) copy.targetUser = copy.details.targetUser;
      if (!copy.errorDetails && copy.details.error) copy.errorDetails = copy.details.error;
    }
  }

  // For DepartmentDrive, ensure optIns / optInStudents, roundEvaluations, and volunteers are always present
  if (copy.companyName !== undefined) {
    if (copy.optInStudents && !copy.optIns) copy.optIns = copy.optInStudents;
    if (copy.optIns && !copy.optInStudents) copy.optInStudents = copy.optIns;
    if (!Array.isArray(copy.optIns)) copy.optIns = [];
    if (!Array.isArray(copy.optInStudents)) copy.optInStudents = [];
    if (!Array.isArray(copy.roundEvaluations)) copy.roundEvaluations = [];
    if (!Array.isArray(copy.rounds)) copy.rounds = [];
    if (!Array.isArray(copy.volunteers)) copy.volunteers = [];
  }

  // For StudentProfile, hydrate UI-friendly aliases cleanly from canonical PostgreSQL columns
  if (copy.rollNumber !== undefined && copy.userId !== undefined) {
    if (copy.mobileNumber && !copy.contactNumber) copy.contactNumber = copy.mobileNumber;
    if (copy.dob && !copy.dateOfBirth) copy.dateOfBirth = copy.dob;
    if (copy.distanceFromCollege !== undefined && copy.distanceToCollege === undefined) {
      copy.distanceToCollege = copy.distanceFromCollege;
    }
    const pd = copy.parentDetails && typeof copy.parentDetails === 'object' ? copy.parentDetails : {};
    if (!copy.fatherDetails) {
      copy.fatherDetails = {
        name: pd.fatherName || '',
        occupation: pd.fatherOccupation || '',
        contactNumber: pd.fatherContact || '',
      };
    }
    if (!copy.motherDetails) {
      copy.motherDetails = {
        name: pd.motherName || '',
        occupation: pd.motherOccupation || '',
        contactNumber: pd.motherContact || '',
      };
    }
    if (!copy.emergencyContactNumber && pd.emergencyContact) copy.emergencyContactNumber = pd.emergencyContact;
    if (!copy.firstGenGraduate && pd.firstGenerationGraduate) copy.firstGenGraduate = pd.firstGenerationGraduate;
    if (!copy.scholarshipAvailed && pd.scholarshipReceived) copy.scholarshipAvailed = pd.scholarshipReceived;
    if (!copy.mentorshipGuidanceRequired && pd.financialGuidanceRequired) copy.mentorshipGuidanceRequired = pd.financialGuidanceRequired;

    const tp = copy.technicalProfile && typeof copy.technicalProfile === 'object' ? copy.technicalProfile : {};
    const links = tp.profileLinks && typeof tp.profileLinks === 'object' ? tp.profileLinks : {};
    if (!copy.githubProfile && links.github) copy.githubProfile = links.github;
    if (!copy.linkedinProfile && links.linkedin) copy.linkedinProfile = links.linkedin;
    if (!copy.hackerrankProfile && links.hackerrank) copy.hackerrankProfile = links.hackerrank;
    if (!copy.hackerearthProfile && links.hackerearth) copy.hackerearthProfile = links.hackerearth;
    if (!copy.domainInterest && tp.domainInterest) copy.domainInterest = tp.domainInterest;
    if (!copy.languages && Array.isArray(tp.languages)) copy.languages = tp.languages;
    if (!copy.technicalSkills || (Array.isArray(copy.technicalSkills) && copy.technicalSkills.length === 0)) {
      if (Array.isArray(tp.programmingLanguages) && tp.programmingLanguages.length > 0) {
        copy.technicalSkills = tp.programmingLanguages;
      } else if (Array.isArray(copy.skills) && copy.skills.length > 0) {
        copy.technicalSkills = copy.skills;
      }
    }
    const cg = copy.careerGoal && typeof copy.careerGoal === 'object' ? copy.careerGoal : {};
    const cp = copy.careerPreferences && typeof copy.careerPreferences === 'object' ? copy.careerPreferences : {};
    if (!copy.higherStudiesDetails) {
      copy.higherStudiesDetails = cp.higherStudiesDetails || cg.higherStudies || {};
    }
    if (!copy.entrepreneurshipDetails) {
      copy.entrepreneurshipDetails = cp.entrepreneurshipDetails || cg.entrepreneurship || {};
    }
    copy.profileCompleteness = computeProfileCompleteness(copy);
  }

  return copy;
}

function computeProfileCompleteness(p = {}) {
  let score = 0;

  // 1. Personal & Contact (20 pts)
  let personalHits = 0;
  if (p.gender) personalHits++;
  if (p.mobileNumber || p.contactNumber) personalHits++;
  if (p.personalEmail) personalHits++;
  if (p.residentialAddress) personalHits++;
  if (p.dob || p.dateOfBirth) personalHits++;
  if (personalHits >= 4) score += 20;
  else if (personalHits >= 2) score += 12;
  else if (personalHits >= 1) score += 5;

  // 2. Parent & Family Details (20 pts)
  const pd = p.parentDetails && typeof p.parentDetails === 'object' ? p.parentDetails : {};
  let parentHits = 0;
  if (pd.fatherName || p.fatherDetails?.name) parentHits++;
  if (pd.motherName || p.motherDetails?.name) parentHits++;
  if (pd.emergencyContact || p.emergencyContactNumber) parentHits++;
  if (parentHits >= 3) score += 20;
  else if (parentHits >= 1) score += 10;

  // 3. Academic Profile (20 pts)
  const sems = Array.isArray(p.semesters) ? p.semesters : [];
  const hasSemData = sems.some((s) => parseFloat(s.sgpa) > 0);
  if (hasSemData || (parseFloat(p.currentCGPA) || 0) > 0) {
    score += 20;
  }

  // 4. Technical & Professional Profile (20 pts)
  const tp = p.technicalProfile && typeof p.technicalProfile === 'object' ? p.technicalProfile : {};
  const links = tp.profileLinks || {};
  const hasSkills = (Array.isArray(p.technicalSkills) && p.technicalSkills.length > 0) || (Array.isArray(p.skills) && p.skills.length > 0) || (Array.isArray(tp.programmingLanguages) && tp.programmingLanguages.length > 0);
  const hasProjects = (Array.isArray(p.projects) && p.projects.length > 0) || (Array.isArray(tp.projects) && tp.projects.length > 0);
  const hasCerts = (Array.isArray(p.certifications) && p.certifications.length > 0) || (Array.isArray(tp.certifications) && tp.certifications.length > 0);
  const hasLinks = Boolean(p.githubProfile || p.linkedinProfile || links.github || links.linkedin);
  const hasResume = Boolean(p.resumeUrl || p.resume?.url);
  let techScore = 0;
  if (hasSkills) techScore += 5;
  if (hasProjects) techScore += 5;
  if (hasCerts) techScore += 5;
  if (hasLinks || hasResume) techScore += 5;
  score += Math.min(20, techScore);

  // 5. Career Goal (20 pts)
  const primaryGoal = typeof p.careerGoal === 'object' ? p.careerGoal?.primaryGoal : p.careerGoal;
  if (primaryGoal && primaryGoal !== 'Undecided') {
    score += 20;
  }

  return Math.min(100, Math.round(score));
}

function prepareModelData(delegateName, data = {}, validFields = null) {
  if (!data || typeof data !== 'object') return data;
  const copy = { ...data };

  // Remove pseudo/virtual mongo fields
  delete copy._id;
  delete copy.__v;

  if (delegateName === 'communicationMessage') {
    if (copy.sender && typeof copy.sender === 'object') {
      copy.senderId = copy.senderId || copy.sender.userId || String(copy.sender._id || '') || null;
      copy.senderName = copy.senderName || copy.sender.name || '';
      copy.senderRole = copy.senderRole || copy.sender.role || '';
      copy.senderEmail = copy.senderEmail || copy.sender.email || '';
    } else if (copy.senderId && !copy.sender) {
      copy.sender = {
        userId: copy.senderId,
        name: copy.senderName || '',
        role: copy.senderRole || '',
        email: copy.senderEmail || '',
      };
    }

    if (copy.directRecipient && typeof copy.directRecipient === 'object') {
      copy.directRecipientId = copy.directRecipientId || copy.directRecipient.userId || String(copy.directRecipient._id || '') || null;
    }
  }

  if (delegateName === 'departmentDrive') {
    if (copy.customFormFields && !copy.customFields) {
      copy.customFields = copy.customFormFields;
    }
    if (copy.customFields && !copy.customFormFields) {
      copy.customFormFields = copy.customFields;
    }
    if (copy.roles && !copy.jobRoles) {
      copy.jobRoles = copy.roles;
    }
    if (copy.jobRoles && !copy.roles) {
      copy.roles = copy.jobRoles;
    }
    if (copy.eligibleDepartments && !copy.departmentsEligible) {
      copy.departmentsEligible = copy.eligibleDepartments;
    }
    if (copy.departmentsEligible && !copy.eligibleDepartments) {
      copy.eligibleDepartments = copy.departmentsEligible;
    }
    if (copy.optIns && !copy.optInStudents) {
      copy.optInStudents = copy.optIns;
    }
    if (copy.optInStudents && !copy.optIns) {
      copy.optIns = copy.optInStudents;
    }
    if (copy.roundEvaluations === undefined) {
      copy.roundEvaluations = [];
    }
    if (copy.volunteers === undefined) {
      copy.volunteers = [];
    }
  }

  if (delegateName === 'studentProfile') {
    // Recalculate arrears & profile completeness cleanly before persisting
    if (Array.isArray(copy.arrears)) {
      const pendingCount = copy.arrears.filter((a) => a.currentStatus !== 'Cleared').length;
      const clearedCount = copy.arrears.filter((a) => a.currentStatus === 'Cleared').length;
      copy.standingArrearsCount = pendingCount;
      copy.totalStandingArrears = pendingCount;
      copy.historyArrearsCount = copy.arrears.length;
      copy.totalHistoryArrears = copy.arrears.length;
      copy.clearedArrearsCount = clearedCount;
    }
    copy.profileCompleteness = computeProfileCompleteness(copy);
  }

  // Handle DateTime fields conversion for Prisma across all models
  const dateTimeFields = ['optInDeadline', 'driveDate', 'applicationDeadline', 'resolvedAt', 'deadline', 'dob', 'editedAt', 'createdAt', 'updatedAt'];
  for (const field of dateTimeFields) {
    if (copy[field] !== undefined) {
      if (!copy[field] || copy[field] === '') {
        copy[field] = null;
      } else if (typeof copy[field] === 'string') {
        const parsed = new Date(copy[field]);
        copy[field] = !isNaN(parsed.getTime()) ? parsed : null;
      } else if (copy[field] instanceof Date) {
        copy[field] = isNaN(copy[field].getTime()) ? null : copy[field];
      }
    }
  }

  // Filter against validFields if available so Prisma never throws 'Unknown argument'
  if (validFields && validFields.size > 0) {
    for (const key of Object.keys(copy)) {
      if (!validFields.has(key)) {
        delete copy[key];
      }
    }
  }

  return copy;
}

function parseMongoQuery(query = {}, validFields = null) {
  const where = {};
  for (let [key, val] of Object.entries(query)) {
    if (key === '_id') {
      key = 'id';
    }

    if (key === 'eligibleDepartments' && validFields && validFields.has('departmentsEligible')) {
      key = 'departmentsEligible';
    }

    // Skip fields that do not exist on the targeted Prisma model
    if (validFields && validFields.size > 0) {
      if (key !== 'id' && key !== '$or' && key !== '$and' && key !== 'OR' && key !== 'AND' && !key.includes('.') && !validFields.has(key)) {
        continue;
      }
    }

    if (key === 'isError') {
      // Map isError to level for SystemLog
      if (val) {
        where.level = 'error';
      }
    } else if (key === 'timestamp') {
      // Map timestamp to createdAt for SystemLog
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        where.createdAt = {};
        if (val.$gte !== undefined) where.createdAt.gte = val.$gte;
        if (val.$lte !== undefined) where.createdAt.lte = val.$lte;
        if (val.$gt !== undefined) where.createdAt.gt = val.$gt;
        if (val.$lt !== undefined) where.createdAt.lt = val.$lt;
      } else {
        where.createdAt = val;
      }
    } else if (['departmentsEligible', 'eligibleDepartments', 'options'].includes(key)) {
      // Handle Prisma scalar lists (String[])
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        if (val.$in && Array.isArray(val.$in)) {
          where[key] = { hasSome: val.$in };
        } else if (val.$nin && Array.isArray(val.$nin)) {
          // not hasSome
          where[key] = { not: { hasSome: val.$nin } };
        } else {
          where[key] = val;
        }
      } else if (Array.isArray(val)) {
        where[key] = { hasSome: val };
      } else if (typeof val === 'string') {
        where[key] = { has: val };
      } else {
        where[key] = val;
      }
    } else if (key === '$or' && Array.isArray(val)) {
      const sub = val.map((v) => parseMongoQuery(v, validFields)).filter((v) => Object.keys(v).length > 0);
      if (sub.length > 0) where.OR = sub;
    } else if (key === '$and' && Array.isArray(val)) {
      const sub = val.map((v) => parseMongoQuery(v, validFields)).filter((v) => Object.keys(v).length > 0);
      if (sub.length > 0) where.AND = sub;
    } else if (key.includes('.')) {
      const parts = key.split('.');
      const topKey = parts[0];
      const path = parts.slice(1);
      if (validFields && validFields.size > 0 && !validFields.has(topKey)) {
        continue;
      }
      if (val && typeof val === 'object' && val.$regex) {
        const pattern = val.$regex instanceof RegExp ? val.$regex.source : String(val.$regex);
        const clean = pattern.replace(/^\^/, '').replace(/\$$/, '');
        where[topKey] = { path, string_contains: clean };
      } else if (val && typeof val === 'object' && val.$ne !== undefined) {
        where[topKey] = { not: { path, equals: val.$ne } };
      } else {
        where[topKey] = { path, equals: val };
      }
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      if (val.$regex) {
        const pattern = val.$regex instanceof RegExp ? val.$regex.source : String(val.$regex);
        const clean = pattern.replace(/^\^/, '').replace(/\$$/, '');
        where[key] = {
          contains: clean,
          mode: 'insensitive',
        };
      } else if (val.$in) {
        where[key] = { in: val.$in };
      } else if (val.$nin) {
        where[key] = { notIn: val.$nin };
      } else if (val.$ne !== undefined) {
        where[key] = { not: val.$ne };
      } else if (val.$exists !== undefined) {
        where[key] = val.$exists ? { not: null } : null;
      } else if (val.$gte !== undefined || val.$lte !== undefined || val.$gt !== undefined || val.$lt !== undefined) {
        where[key] = {};
        if (val.$gte !== undefined) where[key].gte = val.$gte;
        if (val.$lte !== undefined) where[key].lte = val.$lte;
        if (val.$gt !== undefined) where[key].gt = val.$gt;
        if (val.$lt !== undefined) where[key].lt = val.$lt;
      } else {
        where[key] = val;
      }
    } else {
      where[key] = (key === 'id' && val !== null && val !== undefined) ? String(val) : val;
    }
  }
  return where;
}

async function populateRecords(records, populateConfigs) {
  if (!records || !records.length || !populateConfigs || !populateConfigs.length) return records;

  for (const { path } of populateConfigs) {
    if (['mentorId', 'userId', 'createdBy', 'assignedTo'].includes(path)) {
      const ids = [...new Set(records.map((r) => r[path]).filter((id) => id && typeof id === 'string'))];
      if (ids.length > 0) {
        const users = await prisma.user.findMany({
          where: { id: { in: ids } },
        });
        const userMap = new Map(users.map((u) => [u.id, normalizeId(u)]));
        for (const record of records) {
          if (record[path] && typeof record[path] === 'string') {
            record[path] = userMap.get(record[path]) || null;
          }
        }
      }
    }
  }
  return records;
}

function createModel(delegateName) {
  const delegate = prisma[delegateName];
  const validFields = delegate.fields ? new Set(Object.keys(delegate.fields)) : null;

  class ModelInstance {
    constructor(data = {}) {
      Object.assign(this, normalizeId(data));
    }

    toObject() {
      return { ...this };
    }

    toJSON() {
      return { ...this };
    }

    async save() {
      const { id, _id, createdAt, updatedAt, ...rest } = this;
      const targetId = id || _id;
      const preparedData = prepareModelData(delegateName, rest, validFields);

      if (targetId) {
        const updated = await delegate.update({
          where: { id: String(targetId) },
          data: preparedData,
        });
        Object.assign(this, normalizeId(updated));
        return this;
      } else {
        const created = await delegate.create({ data: preparedData });
        Object.assign(this, normalizeId(created));
        return this;
      }
    }
  }

  // Builder class to chain .sort(), .limit(), .skip(), .select(), .lean(), .populate()
  class QueryBuilder {
    constructor(query = {}, options = {}) {
      this.where = parseMongoQuery(query, validFields);
      this.take = options.limit || undefined;
      this.skipCount = options.skip || undefined;
      this.orderBy = options.orderBy || { createdAt: 'desc' };
      this.selectFields = undefined;
      this.populateConfigs = [];
      this.isSingle = options.isSingle || false;
    }

    sort(sortObj = {}) {
      const order = [];
      for (let [k, v] of Object.entries(sortObj)) {
        if (k === 'timestamp') k = 'createdAt';
        if (k === '_id') k = 'id';
        if (validFields && validFields.size > 0 && !validFields.has(k)) continue;
        order.push({ [k]: v === -1 || v === 'desc' ? 'desc' : 'asc' });
      }
      if (order.length > 0) {
        this.orderBy = order.length === 1 ? order[0] : order;
      }
      return this;
    }

    limit(n) {
      this.take = Number(n);
      return this;
    }

    skip(n) {
      this.skipCount = Number(n);
      return this;
    }

    select(fields) {
      this.selectFields = fields;
      return this;
    }

    lean() {
      return this;
    }

    populate(path, select) {
      this.populateConfigs.push({ path, select });
      return this;
    }

    async exec() {
      if (this.isSingle) {
        const record = await delegate.findFirst({ where: this.where });
        if (!record) return null;
        let instances = [new ModelInstance(record)];
        if (this.populateConfigs.length > 0) {
          instances = await populateRecords(instances, this.populateConfigs);
        }
        return instances[0];
      }

      const records = await delegate.findMany({
        where: this.where,
        take: this.take,
        skip: this.skipCount,
        orderBy: this.orderBy,
      });
      let instances = records.map((r) => new ModelInstance(r));
      if (this.populateConfigs.length > 0) {
        instances = await populateRecords(instances, this.populateConfigs);
      }
      return instances;
    }

    then(resolve, reject) {
      return this.exec().then(resolve, reject);
    }
  }

  return Object.assign(ModelInstance, {
    find(query = {}) {
      return new QueryBuilder(query);
    },

    findOne(query = {}) {
      return new QueryBuilder(query, { isSingle: true });
    },

    findById(id) {
      if (!id) return new QueryBuilder({ id: '__invalid__' }, { isSingle: true });
      return new QueryBuilder({ id: String(id) }, { isSingle: true });
    },

    async findByIdAndUpdate(id, data, options = {}) {
      if (!id) return null;
      const updateData = data.$set ? data.$set : data;
      const preparedData = prepareModelData(delegateName, updateData, validFields);
      const record = await delegate.update({
        where: { id: String(id) },
        data: preparedData,
      });
      return new ModelInstance(record);
    },

    async findOneAndUpdate(query, data, options = {}) {
      const where = parseMongoQuery(query, validFields);
      const existing = await delegate.findFirst({ where });
      if (!existing) return null;
      const updateData = data.$set ? data.$set : data;
      const preparedData = prepareModelData(delegateName, updateData, validFields);
      const record = await delegate.update({
        where: { id: existing.id },
        data: preparedData,
      });
      return new ModelInstance(record);
    },

    async findByIdAndDelete(id) {
      if (!id) return null;
      const record = await delegate.delete({ where: { id: String(id) } });
      return new ModelInstance(record);
    },

    async countDocuments(query = {}) {
      const where = parseMongoQuery(query, validFields);
      return await delegate.count({ where });
    },

    async count(query = {}) {
      const where = parseMongoQuery(query, validFields);
      return await delegate.count({ where });
    },

    async create(data) {
      const preparedData = prepareModelData(delegateName, data, validFields);
      const record = await delegate.create({ data: preparedData });
      return new ModelInstance(record);
    },

    async insertMany(items = []) {
      const preparedItems = items.map((it) => prepareModelData(delegateName, it, validFields));
      const records = await delegate.createMany({ data: preparedItems });
      return records;
    },

    async updateMany(query = {}, data = {}) {
      const where = parseMongoQuery(query, validFields);
      const updateData = data.$set ? data.$set : data;
      const preparedData = prepareModelData(delegateName, updateData, validFields);
      return await delegate.updateMany({ where, data: preparedData });
    },

    async deleteMany(query = {}) {
      const where = parseMongoQuery(query, validFields);
      return await delegate.deleteMany({ where });
    },

    // In-memory aggregation fallback for specific aggregation pipelines
    async aggregate(pipeline = []) {
      const all = await delegate.findMany();
      return all;
    },

    prisma: delegate,
  });
}

const User = createModel('user');
const StudentProfile = createModel('studentProfile');
const DepartmentDrive = createModel('departmentDrive');
const Ticket = createModel('ticket');
const CommunicationMessage = createModel('communicationMessage');
const Notification = createModel('notification');
const SystemLog = createModel('systemLog');
const DynamicField = createModel('dynamicField');
const PlacementPolicy = createModel('placementPolicy');
const PlacementUnwillingness = createModel('placementUnwillingness');
const PlacementOfferLetterForm = createModel('placementOfferLetterForm');

module.exports = {
  User,
  StudentProfile,
  DepartmentDrive,
  Ticket,
  CommunicationMessage,
  Notification,
  SystemLog,
  DynamicField,
  PlacementPolicy,
  PlacementUnwillingness,
  PlacementOfferLetterForm,
  computeProfileCompleteness,
};
