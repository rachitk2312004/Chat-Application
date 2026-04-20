const userSocketCounts = new Map();

export function markUserOnline(userId) {
  const current = userSocketCounts.get(userId) || 0;
  userSocketCounts.set(userId, current + 1);
}

export function markUserOffline(userId) {
  const current = userSocketCounts.get(userId) || 0;
  if (current <= 1) {
    userSocketCounts.delete(userId);
    return true;
  }
  userSocketCounts.set(userId, current - 1);
  return false;
}

export function isUserOnline(userId) {
  return userSocketCounts.has(userId);
}
