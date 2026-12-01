require('dotenv').config();
const bcrypt = require('bcryptjs');
const prisma = require('../prisma');

const UNIFIED_PASSWORD = 'Password@123';

async function resetAndSeedDatabase() {
  console.log('--- RESETTING & RE-SEEDING SUPABASE POSTGRESQL ---');

  // 1. CLEAR EXISTING RECORDS
  console.log('1. Clearing existing records from Supabase...');
  await prisma.notification.deleteMany();
  await prisma.systemLog.deleteMany();
  await prisma.ticket.deleteMany();
  await prisma.communicationMessage.deleteMany();
  await prisma.placementUnwillingness.deleteMany();
  await prisma.departmentDrive.deleteMany();
  await prisma.placementPolicy.deleteMany();
  await prisma.dynamicField.deleteMany();
  await prisma.studentProfile.deleteMany();
  await prisma.user.deleteMany();
  console.log('✓ All previous records erased successfully.');

  const hashedPassword = await bcrypt.hash(UNIFIED_PASSWORD, 10);

  // 2. SEED INSTITUTIONAL USERS
  console.log('\n2. Seeding Staff & Leadership Accounts...');

  // Admin
  const admin = await prisma.user.create({
    data: {
      name: 'System Administrator',
      email: 'admin@college.edu',
      password: hashedPassword,
      role: 'admin',
      department: 'Central Administration',
      status: 'active',
      mustChangePassword: false,
    },
  });
  console.log('✓ Admin created: admin@college.edu');

  // Placement Officer
  const placementOfficer = await prisma.user.create({
    data: {
      name: 'Dr. Radhakrishnan (Chief Placement Officer)',
      email: 'placement@college.edu',
      password: hashedPassword,
      role: 'placement_officer',
      department: 'Placement Cell',
      status: 'active',
      mustChangePassword: false,
    },
  });
  console.log('✓ Placement Officer created: placement@college.edu');

  // Department Coordinator
  const coordinator = await prisma.user.create({
    data: {
      name: 'Dr. Suresh Kumar (CSE Coordinator)',
      email: 'coordinator.cse@college.edu',
      password: hashedPassword,
      role: 'department_coordinator',
      department: 'Computer Science and Engineering',
      status: 'active',
      mustChangePassword: false,
    },
  });
  console.log('✓ Department Coordinator created: coordinator.cse@college.edu');

  // Faculty Mentors
  const mentors = [];
  const mentorData = [
    { name: 'Dr. Grace Hopper', email: 'mentor.cse@college.edu' },
    { name: 'Prof. John von Neumann', email: 'neumann.cse@college.edu' },
    { name: 'Dr. Ada Lovelace', email: 'ada.cse@college.edu' },
  ];

  for (const m of mentorData) {
    const created = await prisma.user.create({
      data: {
        name: m.name,
        email: m.email,
        password: hashedPassword,
        role: 'mentor',
        department: 'Computer Science and Engineering',
        status: 'active',
        mustChangePassword: false,
      },
    });
    mentors.push(created);
    console.log(`✓ Faculty Mentor created: ${m.email}`);
  }

  // 3. SEED COHORT OF 12 STUDENTS WITH PROFILES
  console.log('\n3. Seeding 12 Diverse Students & Academic Profiles...');

  const studentCohort = [
    {
      name: 'Dakshan Kumar',
      email: 'student.cse@college.edu',
      rollNumber: '21CS001',
      registerNumber: '711321104001',
      section: 'A',
      category: 'Day Scholar',
      cgpa: 8.85,
      standingArrears: 0,
      historyArrears: 0,
      placementStatus: 'Placed',
      placedCompany: 'Google Cloud India',
      placedPackageLPA: 18.5,
      mentorIndex: 0,
      skills: ['React', 'Node.js', 'PostgreSQL', 'Cloud Architecture'],
    },
    {
      name: 'Priya Dharshini',
      email: 'priya.21cs@college.edu',
      rollNumber: '21CS002',
      registerNumber: '711321104002',
      section: 'A',
      category: 'Hosteller',
      cgpa: 9.15,
      standingArrears: 0,
      historyArrears: 0,
      placementStatus: 'Placed',
      placedCompany: 'Microsoft R&D',
      placedPackageLPA: 22.0,
      mentorIndex: 0,
      skills: ['Distributed Systems', 'Python', 'C++', 'Data Structures'],
    },
    {
      name: 'Rahul R',
      email: 'rahul.21cs@college.edu',
      rollNumber: '21CS003',
      registerNumber: '711321104003',
      section: 'A',
      category: 'Day Scholar',
      cgpa: 7.42,
      standingArrears: 1,
      historyArrears: 2,
      placementStatus: 'Not Placed',
      placedCompany: '',
      placedPackageLPA: 0.0,
      mentorIndex: 0,
      skills: ['Java', 'Spring Boot', 'MySQL'],
    },
    {
      name: 'Sneha Venkatesh',
      email: 'sneha.21cs@college.edu',
      rollNumber: '21CS004',
      registerNumber: '711321104004',
      section: 'A',
      category: 'Hosteller',
      cgpa: 8.30,
      standingArrears: 0,
      historyArrears: 0,
      placementStatus: 'Placed',
      placedCompany: 'Zoho Corporation',
      placedPackageLPA: 8.5,
      mentorIndex: 1,
      skills: ['Full Stack Development', 'JavaScript', 'Django'],
    },
    {
      name: 'Karthik Raja',
      email: 'karthik.21cs@college.edu',
      rollNumber: '21CS005',
      registerNumber: '711321104005',
      section: 'B',
      category: 'Day Scholar',
      cgpa: 6.85,
      standingArrears: 2,
      historyArrears: 3,
      placementStatus: 'Not Placed',
      placedCompany: '',
      placedPackageLPA: 0.0,
      mentorIndex: 1,
      skills: ['HTML/CSS', 'JavaScript', 'PHP'],
    },
    {
      name: 'Ananya Ramesh',
      email: 'ananya.21cs@college.edu',
      rollNumber: '21CS006',
      registerNumber: '711321104006',
      section: 'B',
      category: 'Hosteller',
      cgpa: 8.70,
      standingArrears: 0,
      historyArrears: 1,
      placementStatus: 'Placed',
      placedCompany: 'TCS Digital',
      placedPackageLPA: 7.0,
      mentorIndex: 1,
      skills: ['Machine Learning', 'Data Science', 'Python'],
    },
    {
      name: 'Vigneshwaran S',
      email: 'vignesh.21cs@college.edu',
      rollNumber: '21CS007',
      registerNumber: '711321104007',
      section: 'B',
      category: 'Day Scholar',
      cgpa: 7.95,
      standingArrears: 0,
      historyArrears: 0,
      placementStatus: 'Not Placed',
      placedCompany: '',
      placedPackageLPA: 0.0,
      mentorIndex: 2,
      skills: ['Cybersecurity', 'Linux', 'Network Security'],
    },
    {
      name: 'Deepika Murugan',
      email: 'deepika.21cs@college.edu',
      rollNumber: '21CS008',
      registerNumber: '711321104008',
      section: 'B',
      category: 'Hosteller',
      cgpa: 9.35,
      standingArrears: 0,
      historyArrears: 0,
      placementStatus: 'Placed',
      placedCompany: 'Amazon AWS',
      placedPackageLPA: 26.5,
      mentorIndex: 2,
      skills: ['AWS', 'Kubernetes', 'Go', 'Microservices'],
    },
    {
      name: 'Arvind Swamy',
      email: 'arvind.21cs@college.edu',
      rollNumber: '21CS009',
      registerNumber: '711321104009',
      section: 'C',
      category: 'Day Scholar',
      cgpa: 6.50,
      standingArrears: 3,
      historyArrears: 4,
      placementStatus: 'Not Placed',
      placedCompany: '',
      placedPackageLPA: 0.0,
      mentorIndex: 2,
      skills: ['Basic C', 'Python', 'Web Basics'],
    },
    {
      name: 'Meera Nambiar',
      email: 'meera.21cs@college.edu',
      rollNumber: '21CS010',
      registerNumber: '711321104010',
      section: 'C',
      category: 'Hosteller',
      cgpa: 8.10,
      standingArrears: 0,
      historyArrears: 0,
      placementStatus: 'Not Placed',
      placedCompany: '',
      placedPackageLPA: 0.0,
      mentorIndex: 0,
      skills: ['UI/UX Design', 'Figma', 'Front-End React'],
    },
    {
      name: 'Harish Kalyan',
      email: 'harish.21cs@college.edu',
      rollNumber: '21CS011',
      registerNumber: '711321104011',
      section: 'C',
      category: 'Day Scholar',
      cgpa: 7.75,
      standingArrears: 0,
      historyArrears: 1,
      placementStatus: 'Placed',
      placedCompany: 'Infosys Specialist Programmer',
      placedPackageLPA: 9.5,
      mentorIndex: 1,
      skills: ['Java', 'Algorithms', 'SQL'],
    },
    {
      name: 'Kavitha Selvam',
      email: 'kavitha.21cs@college.edu',
      rollNumber: '21CS012',
      registerNumber: '711321104012',
      section: 'C',
      category: 'Hosteller',
      cgpa: 8.60,
      standingArrears: 0,
      historyArrears: 0,
      placementStatus: 'Placed',
      placedCompany: 'ThoughtWorks',
      placedPackageLPA: 11.0,
      mentorIndex: 2,
      skills: ['TDD', 'Agile Architecture', 'TypeScript', 'Node.js'],
    },
  ];

  for (const s of studentCohort) {
    const assignedMentor = mentors[s.mentorIndex];

    const studentUser = await prisma.user.create({
      data: {
        name: s.name,
        email: s.email,
        password: hashedPassword,
        role: 'student',
        department: 'Computer Science and Engineering',
        rollNumber: s.rollNumber,
        mentorId: assignedMentor.id,
        status: 'active',
        mustChangePassword: false,
      },
    });

    await prisma.studentProfile.create({
      data: {
        userId: studentUser.id,
        rollNumber: s.rollNumber,
        registerNumber: s.registerNumber,
        name: s.name,
        email: s.email,
        department: 'Computer Science and Engineering',
        section: s.section,
        batch: '2023-2027',
        studentCategory: s.category,
        mentorId: assignedMentor.id,
        currentCGPA: s.cgpa,
        totalStandingArrears: s.standingArrears,
        totalHistoryArrears: s.historyArrears,
        standingArrearsCount: s.standingArrears,
        historyArrearsCount: s.historyArrears,
        clearedArrearsCount: 0,
        placementStatus: {
          isPlaced: s.placementStatus === 'Placed',
          placementType: s.placementStatus === 'Placed' ? 'On-Campus' : 'None',
          companyName: s.placedCompany || '',
          packageCTC: s.placedPackageLPA || 0.0,
          jobRole: s.placementStatus === 'Placed' ? 'Software Development Engineer' : '',
        },
        placedCompany: s.placedCompany,
        placedPackageLPA: s.placedPackageLPA,
        careerGoal: {
          primaryGoal: 'Placement',
          higherStudies: { studyLocation: 'India' },
        },
        technicalProfile: {
          domainInterest: s.skills[0] || 'Software Engineering',
          programmingLanguages: s.skills,
        },
        technicalSkills: s.skills,
        skills: s.skills,
        careerPreferences: {
          primaryGoal: s.placementStatus === 'Placed' ? 'Corporate Placement' : 'Placement & Career Growth',
          targetDomain: s.skills[0] || 'Software Engineering',
          locationPreference: 'India',
        },
        parentDetails: {
          fatherName: `${s.name.split(' ')[0]} Father`,
          motherName: `${s.name.split(' ')[0]} Mother`,
          annualIncome: '6,00,000',
        },
        semesters: [
          { semesterNumber: 1, sgpa: s.cgpa - 0.2 > 0 ? Number((s.cgpa - 0.2).toFixed(2)) : 7.0, credits: 21 },
          { semesterNumber: 2, sgpa: s.cgpa + 0.1 <= 10 ? Number((s.cgpa + 0.1).toFixed(2)) : 9.5, credits: 22 },
          { semesterNumber: 3, sgpa: s.cgpa, credits: 24 },
          { semesterNumber: 4, sgpa: s.cgpa, credits: 23 },
          { semesterNumber: 5, sgpa: s.cgpa, credits: 22 },
        ],
      },
    });

    console.log(`✓ Student & Profile created: ${s.rollNumber} - ${s.name}`);
  }

  // 4. SEED PLACEMENT POLICY
  console.log('\n4. Seeding Institutional Placement Policy...');
  await prisma.placementPolicy.create({
    data: {
      batch: '2023-2027',
      ctcMultiplier: 2.0,
      minCtcIncreaseLpa: 3.0,
      dreamTierThresholdLpa: 10.0,
      allowDreamUpgrade: true,
      maxOffersAllowed: 2,
      policyDescription: 'Students already placed can only attend drives offering at least 2x current CTC or Dream tier (>= 10 LPA).',
      isConfigured: true,
      updatedBy: placementOfficer.id,
    },
  });
  console.log('✓ Default Placement Policy active for Batch 2023-2027');

  // 5. SEED DYNAMIC TEMPLATES
  console.log('\n5. Seeding Dynamic Templates...');
  const templateFields = [
    { fieldKey: 'sem_1_sgpa', fieldName: 'Semester 1 SGPA', category: 'semester_academics', fieldType: 'number', semesterNumber: 1, isRequired: true },
    { fieldKey: 'sem_2_sgpa', fieldName: 'Semester 2 SGPA', category: 'semester_academics', fieldType: 'number', semesterNumber: 2, isRequired: true },
    { fieldKey: 'sem_3_sgpa', fieldName: 'Semester 3 SGPA', category: 'semester_academics', fieldType: 'number', semesterNumber: 3, isRequired: true },
    { fieldKey: 'sem_4_sgpa', fieldName: 'Semester 4 SGPA', category: 'semester_academics', fieldType: 'number', semesterNumber: 4, isRequired: true },
    { fieldKey: 'sem_5_sgpa', fieldName: 'Semester 5 SGPA', category: 'semester_academics', fieldType: 'number', semesterNumber: 5, isRequired: false },
    { fieldKey: 'sem_6_sgpa', fieldName: 'Semester 6 SGPA', category: 'semester_academics', fieldType: 'number', semesterNumber: 6, isRequired: false },
    { fieldKey: 'sem_7_sgpa', fieldName: 'Semester 7 SGPA', category: 'semester_academics', fieldType: 'number', semesterNumber: 7, isRequired: false },
    { fieldKey: 'sem_8_sgpa', fieldName: 'Semester 8 SGPA', category: 'semester_academics', fieldType: 'number', semesterNumber: 8, isRequired: false },
    { fieldKey: 'certifications', fieldName: 'Global Certifications', category: 'student_profile', fieldType: 'text', isRequired: false },
    { fieldKey: 'github_profile', fieldName: 'GitHub URL', category: 'student_profile', fieldType: 'text', isRequired: false },
    { fieldKey: 'linkedin_profile', fieldName: 'LinkedIn URL', category: 'student_profile', fieldType: 'text', isRequired: false },
  ];

  for (const f of templateFields) {
    await prisma.dynamicField.create({ data: f });
  }
  console.log(`✓ Seeded ${templateFields.length} dynamic template fields.`);

  // 6. SEED ON-CAMPUS DEPARTMENT DRIVE
  console.log('\n6. Seeding On-Campus Placement Drive...');
  await prisma.departmentDrive.create({
    data: {
      companyName: 'Amazon Development Centre',
      companyLogo: 'https://upload.wikimedia.org/wikipedia/commons/a/a9/Amazon_logo.svg',
      driveType: 'On-Campus',
      jobRoles: [
        {
          roleName: 'Software Development Engineer - I (SDE-1)',
          ctc: '28 LPA',
          minCGPA: 8.0,
          maxStandingArrears: 0,
        },
        {
          roleName: 'Cloud Support Associate',
          ctc: '14 LPA',
          minCGPA: 7.0,
          maxStandingArrears: 1,
        },
      ],
      departmentsEligible: ['Computer Science and Engineering', 'Information Technology'],
      driveDate: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000), // in 14 days
      applicationDeadline: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000), // in 5 days
      status: 'Active',
      rounds: [
        { roundNumber: 1, roundName: 'Online Coding Assessment' },
        { roundNumber: 2, roundName: 'Technical Interview I' },
        { roundNumber: 3, roundName: 'Technical & System Design II' },
        { roundNumber: 4, roundName: 'HR & Leadership Principles' },
      ],
      createdBy: placementOfficer.id,
    },
  });
  console.log('✓ Amazon SDE On-Campus Placement Drive created.');

  // 7. SEED INITIAL SUPPORT TICKET
  console.log('\n7. Seeding Initial Support Ticket...');
  await prisma.ticket.create({
    data: {
      ticketNumber: 'FIX-1001',
      userId: coordinator.id,
      ticketType: 'problem_fix',
      category: 'Analytics/Dashboard',
      subject: 'Semester 5 Progression Export Verification',
      description: 'Department coordinator requested verification for the safe Excel export for batch 2023-2027.',
      priority: 'Low',
      status: 'Open',
      replies: [],
    },
  });
  console.log('✓ Support ticket FIX-1001 created.');

  console.log('\n======================================================');
  console.log('ALL RECORDS SUCCESSFULLY RE-SEEDED INTO SUPABASE POSTGRESQL');
  console.log('Password for ALL accounts: Password@123');
  console.log('======================================================');
}

resetAndSeedDatabase()
  .catch((e) => {
    console.error('Reset & Seed Error:', e);
  })
  .finally(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
