const prisma = require('../prisma');

/**
 * Dispatch a single in-app notification
 */
const createNotification = async ({
  recipientId,
  recipient,
  sender,
  type = 'message_received',
  title,
  message,
  relatedId = null,
  link = '',
}) => {
  const targetUserId = recipientId || recipient;
  if (!targetUserId || !title || !message) return null;

  try {
    const notification = await prisma.notification.create({
      data: {
        userId: String(targetUserId),
        title,
        message,
        type,
        link: link || '',
        isRead: false,
      },
    });

    return notification;
  } catch (err) {
    console.error('Failed to create notification:', err.message);
    return null;
  }
};

/**
 * Dispatch bulk notifications to a list of recipient IDs
 */
const createBulkNotifications = async ({
  recipientIds = [],
  sender,
  type = 'message_received',
  title,
  message,
  relatedId = null,
  link = '',
}) => {
  if (!recipientIds.length || !title || !message) return 0;

  try {
    const data = recipientIds.map((id) => ({
      userId: String(id),
      title,
      message,
      type,
      link: link || '',
      isRead: false,
    }));

    const result = await prisma.notification.createMany({
      data,
      skipDuplicates: true,
    });

    return result.count;
  } catch (err) {
    console.error('Failed to create bulk notifications:', err.message);
    return 0;
  }
};

module.exports = {
  createNotification,
  createBulkNotifications,
};
