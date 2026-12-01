# Student Academic Personal and Career Profiling System

A full-stack unified institutional platform combining student academic, personal, arrear history, and career profiling with multi-role placement tracking, progressive drive evaluation, communication channels, and dynamic Excel reporting.

---

## 🛠️ Tech Stack

- **Frontend:** React, Vite, Bootstrap 5, Axios, SweetAlert2 (`client/`)
- **Backend:** Node.js, Express (`server/`)
- **Database & ORM:** PostgreSQL (Supabase) via Prisma (`server/prisma/schema.prisma`)
- **Authentication:** JWT + Clerk (`@clerk/express`, `@clerk/clerk-react`)
- **Reporting:** XLSX / ExcelJS dynamic institutional & drive-level Excel exports

---

## 🌟 Built Modules & Roles

### 1. Common Authentication & Password Policy
- **Unified Login:** Email & password authentication with **Forgot Password** and single-use **24-hour temporary passwords** for invited or reset users.
- **Role-Based Access Control:** Automatic redirection and API authorization for `admin`, `department_coordinator`, `mentor`, `placement_officer`, and `student`.

### 2. Administrator Role
- **User & Staff Management:** Create/update/toggle status for Placement Officers, Department Coordinators, Mentors, and Students; bulk Excel onboarding with downloadable templates.
- **Dynamic Fields & Template Customizer:** View, create, edit, activate/deactivate, and delete custom fields across `student_profile`, `semester_academics`, `excel_export`, `placement_requirement`, and `general`.
- **System Activity & Error Logs:** Audit authentication, system events, and error diagnostics with date, level, and module filters.
- **Account Deletion & Support Tickets:** Review deletion requests and manage institutional support tickets.

### 3. Department Coordinator Role
- **Departmental Intelligence & Analytics:** Fast filtering across CGPA, Placement Status, Career Goal, Domain Interest, Section, Category, Mentor, and Arrear Status Type (`Standing`, `Cleared`, `History`, `None`).
- **Students & Mentors Directory:** Full student profile inspection modal, single/bulk mentor assignment, and privacy-safe Excel exports.
- **Department-Specific Drives:** Post and manage department-scoped drives (`isDepartmentSpecific: true`) with multi-role configuration and thread cleanup on deletion.
- **Communication Hub:** Broadcast notices to department students/mentors or sections with creator edit/delete support.

### 4. Faculty Mentor Role
- **Mentee Analytics & Monitoring:** Track assigned mentees' academic progression, arrears, career goals, and profile completeness.
- **Mentorship Communication:** Dedicated mentorship channel and 1-on-1 direct messaging.

### 5. Placement Officer Role
- **Drive Management:** Create and edit college-wide/department placement drives with full eligibility rules, multi-role builders, custom form fields, and automatic communication thread sync/cleanup.
- **Progressive Rounds Evaluator:** Round-by-round candidate tracking where Round *k* (> 1) automatically filters to candidates who cleared all prior rounds, with 1-click **Cleared / Failed / Absent** and bulk actions.
- **Placement Volunteers:** Assign specific students per drive with restricted access to update round-level evaluations only.
- **Placement Aspirants & Offer Verification:** Mark students as Placed directly from Aspirants (prompting student offer upload), verify submitted offer letters, and view post-internship conversion outcomes.
- **Placement Unwillingness & Permit Placement:** Track non-placement undertakings and unlock/permit students to opt back into Campus Placements.
- **Excels Center:** Dynamic drive-wise and institutional Excel exports.

### 6. Student Role
- **Profile & Completeness Tracking:** Multi-section academic, personal, technical, project, certification (including internship certifications), and PDF resume upload with live completeness percentage.
- **Campus Drives & Opt-In:** Eligible drives view, role preference selection, and opt-in/opt-out tracking (hidden automatically when Career Goal is not `Placement`).
- **Offer Letter & Post-Internship Conversion:** Submit FTE/Internship offer letters; for internships, track duration and automatically report conversion to Full-Time or post-internship status (`Certifications for Upskilling`, `Different Company Job`, `Career Break`, `Higher Studies`, `Government Exam Prep / Join`).
- **Placement Unwillingness Form:** Available when Career Goal is set outside `Placement`.
- **Volunteer Duty Tab:** Appears for students assigned as drive volunteers to update round clearances.
- **Communication Hub & Support Desk:** Channel discussions, 1-on-1 DMs, creator edit/delete, and support tickets.

---

## ⚙️ Environment Setup

1. **Server environment (`server/.env`):** Copy `server/.env.example` to `server/.env` and configure `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, and Clerk/SMTP keys.
2. **Client environment (`client/.env`):** Copy `client/.env.example` to `client/.env` and set `VITE_CLERK_PUBLISHABLE_KEY`.

---

## 🚀 Running the Application

```bash
# 1. Install dependencies
cd server && npm install
cd ../client && npm install

# 2. Sync Prisma schema & generate client
cd ../server
npx prisma generate
npx prisma db push

# 3. Start Server (port 5000)
npm run dev

# 4. Start Client (port 5173, in a separate terminal)
cd ../client
npm run dev
```

Open **`http://localhost:5173`** in your browser.

---

## 🔑 Demo Login Credentials

| Role | Email | Seed Password |
| :--- | :--- | :--- |
| **System Administrator** | `admin@college.edu` | `AdminPassword123!` |
| **CSE Department Coordinator** | `coordinator.cse@college.edu` | `CoordPassword123!` |
| **Placement Officer** | `placement@college.edu` | `PlacementPassword123!` |
| **Faculty Mentor (CSE)** | `mentor.cse@college.edu` | `MentorPassword123!` |
| **Student (CSE)** | `student.cse@college.edu` | `StudentPassword123!` |
