const prisma = require('../prisma');

const logSystemEvent = async ({
  level = 'info',
  isError = false,
  module = 'system',
  action,
  message,
  performedBy = null,
  targetUser = null,
  req = null,
  details = {},
  error = null,
}) => {
  try {
    let ipAddress = '';
    let userAgent = '';
    let userId = null;

    if (req) {
      ipAddress = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || '';
      userAgent = req.headers['user-agent'] || '';
      if (!performedBy && req.user) {
        userId = req.user.id || req.user._id;
        performedBy = {
          userId: userId,
          name: req.user.name,
          email: req.user.email,
          role: req.user.role,
        };
      }
    }

    if (performedBy && performedBy.userId) {
      userId = performedBy.userId;
    }

    let errorDetails = { message: '', stack: '', code: '' };
    if (error) {
      isError = true;
      level = 'error';
      errorDetails = {
        message: error.message || String(error),
        stack: error.stack || '',
        code: error.code || error.statusCode || 'ERR_INTERNAL',
      };
    }

    await prisma.systemLog.create({
      data: {
        userId: userId || undefined,
        level,
        module,
        action: action || 'UNKNOWN',
        ipAddress,
        userAgent,
        details: {
          message: message || '',
          isError,
          performedBy: performedBy || { name: 'System', role: 'system' },
          targetUser: targetUser || {},
          error: errorDetails,
          ...details,
        },
      },
    });
  } catch (err) {
    console.error('Failed to write system log:', err.message);
  }
};

module.exports = { logSystemEvent };
