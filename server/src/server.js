const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const path = require('path');
const prisma = require('./prisma');
const { clerkMiddleware } = require('@clerk/express');

dotenv.config();

const authRoutes = require('./routes/authRoutes');
const adminRoutes = require('./routes/adminRoutes');
const coordinatorRoutes = require('./routes/coordinatorRoutes');
const mentorRoutes = require('./routes/mentorRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const ticketRoutes = require('./routes/ticketRoutes');
const placementRoutes = require('./routes/placementRoutes');
const excelRoutes = require('./routes/excelRoutes');
const studentRoutes = require('./routes/studentRoutes');
const communicationRoutes = require('./routes/communicationRoutes');
const { logSystemEvent } = require('./utils/logger');

const app = express();

// Middleware
app.use(cors({
  origin: process.env.CLIENT_URL || 'http://localhost:5173',
  credentials: true,
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(clerkMiddleware());

// Serve static uploads (for student resumes, documents)
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// Request logger for debugging (non-blocking)
app.use((req, res, next) => {
  if (req.url.startsWith('/api') && process.env.NODE_ENV !== 'production') {
    console.log(`[${req.method}] ${req.url}`);
  }
  next();
});

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/coordinator', coordinatorRoutes);
app.use('/api/mentor', mentorRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/tickets', ticketRoutes);
app.use('/api/placement', placementRoutes);
app.use('/api/excels', excelRoutes);
app.use('/api/student', studentRoutes);
app.use('/api/communication', communicationRoutes);

// Health check endpoint (Strictly Supabase PostgreSQL)
app.get('/api/health', async (req, res) => {
  let dbStatus = 'disconnected';
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbStatus = 'connected';
  } catch (e) {
    dbStatus = 'error: ' + e.message;
  }

  res.status(200).json({
    status: 'online',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    database: {
      provider: 'Supabase PostgreSQL (Prisma)',
      status: dbStatus,
    },
    auth: 'Clerk / Institutional Session',
  });
});

// Centralized Error Handling Middleware
app.use(async (err, req, res, next) => {
  console.error('Unhandled Application Error:', err);

  try {
    await logSystemEvent({
      level: 'error',
      isError: true,
      module: 'system',
      action: 'UNHANDLED_SERVER_EXCEPTION',
      message: err.message || 'An unhandled server exception occurred.',
      error: err,
      req,
    });
  } catch (logErr) {
    console.error('Failed to record unhandled error into SystemLog:', logErr);
  }

  const statusCode = res.statusCode === 200 ? 500 : res.statusCode;
  res.status(statusCode).json({
    success: false,
    message: err.message || 'Internal Server Error',
    stack: process.env.NODE_ENV === 'production' ? null : err.stack,
  });
});

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  console.log(`SCAPS Server running strictly on Supabase PostgreSQL (Prisma) on port ${PORT}.`);
});

module.exports = app;
