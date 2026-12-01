const express = require('express');
const router = express.Router();
const prisma = require('../prisma');
const { protect } = require('../middleware/auth');
const { createNotification } = require('../services/notificationService');
const { logSystemEvent } = require('../utils/logger');

router.use(protect);

// @route   POST /api/tickets
// @desc    Raise a support or feature request ticket
router.post('/', async (req, res) => {
  try {
    const { ticketType, category, subject, description, priority } = req.body;

    if (!ticketType || !subject || !description) {
      return res.status(400).json({
        success: false,
        message: 'ticketType, subject, and description are required.',
      });
    }

    if (ticketType === 'feature_modification') {
      const allowedRoles = ['placement_officer', 'department_coordinator', 'admin'];
      if (!allowedRoles.includes(req.user.role)) {
        return res.status(403).json({
          success: false,
          message: 'Only Placement Officers and Department Coordinators can raise Feature / Modification tickets.',
        });
      }
    }

    const count = await prisma.ticket.count();
    const prefix = ticketType === 'feature_modification' ? 'FMR' : 'FIX';
    const ticketNumber = `${prefix}-${1000 + count + 1}`;

    const userId = req.user.id || String(req.user._id);

    const ticket = await prisma.ticket.create({
      data: {
        ticketNumber,
        userId,
        ticketType,
        category: category || 'Other',
        subject: subject.trim(),
        description: description.trim(),
        priority: priority || 'Medium',
        status: 'Open',
        replies: [],
      },
    });

    await logSystemEvent({
      action: 'TICKET_CREATED',
      module: 'tickets',
      performedBy: { userId, name: req.user.name, email: req.user.email, role: req.user.role },
      details: { ticketNumber, subject },
      req,
    });

    return res.status(201).json({
      success: true,
      message: `Ticket ${ticketNumber} submitted successfully.`,
      ticket,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   GET /api/tickets
// @desc    List tickets with filters & counts
router.get('/', async (req, res) => {
  try {
    const { status, priority, ticketType, search } = req.query;
    const userId = req.user.id || String(req.user._id);

    const where = {};
    if (req.user.role !== 'admin') {
      where.userId = userId;
    }
    if (status && status !== 'all') where.status = status;
    if (priority && priority !== 'all') where.priority = priority;
    if (ticketType && ticketType !== 'all') where.ticketType = ticketType;
    if (search) {
      where.OR = [
        { subject: { contains: search, mode: 'insensitive' } },
        { ticketNumber: { contains: search, mode: 'insensitive' } },
      ];
    }

    const tickets = await prisma.ticket.findMany({
      where,
      include: {
        user: {
          select: { id: true, name: true, email: true, role: true, department: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    // Compute status counts for KPI dashboard cards
    const baseWhere = req.user.role !== 'admin' ? { userId } : {};
    const [total, open, inProgress, resolved, closed] = await Promise.all([
      prisma.ticket.count({ where: baseWhere }),
      prisma.ticket.count({ where: { ...baseWhere, status: 'Open' } }),
      prisma.ticket.count({ where: { ...baseWhere, status: 'In Progress' } }),
      prisma.ticket.count({ where: { ...baseWhere, status: 'Resolved' } }),
      prisma.ticket.count({ where: { ...baseWhere, status: 'Closed' } }),
    ]);

    // Map to include raisedBy for backwards-compatibility with frontend UI
    const mapped = tickets.map((t) => ({
      ...t,
      _id: t.id,
      raisedBy: {
        userId: t.user?.id || '',
        name: t.user?.name || 'Institutional User',
        email: t.user?.email || '',
        role: t.user?.role || 'user',
        department: t.user?.department || '',
      },
    }));

    return res.status(200).json({
      success: true,
      count: mapped.length,
      tickets: mapped,
      counts: {
        total,
        open,
        inProgress,
        resolved,
        closed,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   GET /api/tickets/:id
// @desc    Get single ticket
router.get('/:id', async (req, res) => {
  try {
    const ticket = await prisma.ticket.findUnique({
      where: { id: req.params.id },
      include: {
        user: { select: { id: true, name: true, email: true, role: true, department: true } },
      },
    });

    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Ticket not found.' });
    }

    const mapped = {
      ...ticket,
      _id: ticket.id,
      raisedBy: {
        userId: ticket.user?.id || '',
        name: ticket.user?.name || 'Institutional User',
        email: ticket.user?.email || '',
        role: ticket.user?.role || 'user',
        department: ticket.user?.department || '',
      },
    };

    return res.status(200).json({ success: true, ticket: mapped });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   POST /api/tickets/:id/reply
// @desc    Add a reply to ticket
router.post('/:id/reply', async (req, res) => {
  try {
    const { content } = req.body;
    if (!content || !content.trim()) {
      return res.status(400).json({ success: false, message: 'Reply content cannot be empty.' });
    }

    const ticket = await prisma.ticket.findUnique({
      where: { id: req.params.id },
    });

    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Ticket not found.' });
    }

    const userId = req.user.id || String(req.user._id);
    const existingReplies = Array.isArray(ticket.replies) ? ticket.replies : [];
    const newReply = {
      senderId: userId,
      senderName: req.user.name,
      senderRole: req.user.role,
      content: content.trim(),
      sentAt: new Date().toISOString(),
    };

    const updated = await prisma.ticket.update({
      where: { id: req.params.id },
      data: {
        replies: [...existingReplies, newReply],
      },
      include: {
        user: { select: { id: true, name: true, email: true, role: true, department: true } },
      },
    });

    const mapped = {
      ...updated,
      _id: updated.id,
      raisedBy: {
        userId: updated.user?.id || '',
        name: updated.user?.name || 'Institutional User',
        email: updated.user?.email || '',
        role: updated.user?.role || 'user',
        department: updated.user?.department || '',
      },
    };

    return res.status(200).json({ success: true, ticket: mapped });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// @route   PUT /api/tickets/:id/status
// @desc    Update ticket status (Admin only)
router.put('/:id/status', async (req, res) => {
  try {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Admin access required.' });
    }

    const { status, adminNotes } = req.body;
    const updateData = {};
    if (status) updateData.status = status;
    if (adminNotes !== undefined) updateData.adminNotes = adminNotes;
    if (status === 'Resolved' || status === 'Closed') {
      updateData.resolvedAt = new Date();
    }

    const updated = await prisma.ticket.update({
      where: { id: req.params.id },
      data: updateData,
      include: {
        user: { select: { id: true, name: true, email: true, role: true, department: true } },
      },
    });

    const mapped = {
      ...updated,
      _id: updated.id,
      raisedBy: {
        userId: updated.user?.id || '',
        name: updated.user?.name || 'Institutional User',
        email: updated.user?.email || '',
        role: updated.user?.role || 'user',
        department: updated.user?.department || '',
      },
    };

    return res.status(200).json({ success: true, ticket: mapped });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
