# Zync 💬

Gen-Z style real-time chat application using:

- **React + Vite** (client)
- **Node.js + Express + Socket.io** (server)
- **PostgreSQL** (primary database)
- **Redis** (optional, for presence scaling and queues)

## Why this stack

- **PostgreSQL** is the source of truth for users, chats, groups, messages, blocks, and friendships.
- **Redis** is optional at first and useful for online status, pub/sub, and horizontal scaling later.
- **MongoDB is not required** if Postgres is used well.

## Project structure

```text
client/    # React + Vite UI
server/    # Express API + Socket.io + Postgres migrations
```

## Features

### Authentication & account

- **Register** with username, email, and password (pending signup until email is verified).
- **Email verification** via OTP sent with **Nodemailer** (dev fallback: OTP logged to server console if SMTP is not set).
- **Resend verification OTP** with cooldown support.
- **Login** with JWT (Bearer token for API and Socket.io).
- **Forgot password**: request OTP, then reset password.
- **Protected routes**: `/api/users/me` and all chat/friend endpoints require auth.

### Users & discovery

- **User search** (authenticated) to find people by query.
- **Profile / status**: last seen stored on disconnect; **online / offline** presence via Socket.io.
- **Per-user status API** for direct chats (online vs formatted last seen).

### Friends & social

- **Send friend request** to another user.
- **Incoming requests** list and **accept** (creates friendship).
- **Sent requests** list (pending state).
- **Friends list** for starting 1:1 chats.
- **Block / unblock** user; **block status** check for the active direct chat.
- Direct messaging is **disabled** when either side has blocked the other.

### Direct (1:1) chat

- Chat only with **accepted friends** (friendship enforced on API and socket).
- **Real-time messages** via Socket.io (`direct:message` / `direct:message:new`).
- **Reply to a message** (quoted context shown in the thread).
- **Unread badges** on the sidebar when a chat is not open.
- **Enter to send** in the composer.
- **Fixed-height message pane** with **internal scroll**; **pagination**: loads latest page first, **scroll up** to load older messages (`limit`, `before` query params on the messages HTTP API).
- **Select messages** mode in the header: **Delete for me** (any message), **Delete for everyone** (only your own), **Edit** (one of your messages at a time).
- Deleted-for-everyone messages show as *“This message was deleted”*; edited messages show *(edited)*.

### Group chat

- **Create group** with a name; optional initial members from your friends.
- **List my groups** with member count and your role.
- **Real-time group messages** (`group:message` / `group:message:new` to the chat room).
- **Reply to a message** in groups (same reply model as direct).
- **Members modal**: list members, roles; **admins** can **add friends** to the group, **remove** members, **promote** to admin.
- **Delete group** (admin only) — removes the chat for everyone.
- **Unread badges** for groups when not viewing that chat.
- Same **message selection**, **edit**, **delete for me / everyone**, and **scroll + pagination** behavior as direct chat.

### Messages (HTTP + realtime sync)

- **GET** `/api/chats/direct/:userId/messages` and `/api/chats/groups/:groupId/messages`  
  - Query: `limit` (default 50, capped), optional `before` (message id) for older pages.  
  - Response includes `chatId`, `messages`, `hasMore`.
- **PATCH** `/api/messages/:messageId` — edit text (sender only; not if deleted for everyone).
- **DELETE** `/api/messages/:messageId?scope=me|everyone`  
  - `me`: hide from your view only.  
  - `everyone`: only the **sender** can delete for everyone.
- Socket broadcasts (for open clients): `message:updated`, `message:hidden_for_me`, `message:deleted_for_everyone`.

### Realtime (Socket.io)

- JWT auth on connect; joins `user:<id>` and all `chat:<chatId>` rooms the user belongs to.
- **Presence**: `presence:online`, `presence:offline` (with `lastSeenAt` when going offline).
- **Typing** (broadcast): `typing:start`, `typing:stop` with `chatId` and `userId`.
- **Direct / group** message send with optional `replyToMessageId` and acknowledgment callbacks.

### UI notes

- Sidebar: search, friend requests, friends, groups, unread counts.
- Main panel: chat header (block, select messages, logout, group admin actions), scrollable thread, reply bar, composer.
- Responsive layout: sidebar and chat adapt on smaller widths.

## Quick start (no Docker)

### 0) Install & configure services manually

- Install **PostgreSQL 15+** locally and create a database named `chat_app` (or change `DATABASE_URL`).
- (Optional but recommended) Install **Redis 7+** locally and start it on port `6379`.
- Copy `server/.env.example` to `server/.env` and update:
  - `DATABASE_URL` to match your local Postgres setup.
  - `JWT_SECRET` to any strong random string.
  - `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` for OTP email sending.
  - `REDIS_URL` only if you have Redis running.

### 1) Server

```bash
cd server
npm install
cp .env.example .env   # then edit .env as needed
npm run db:migrate     # creates tables in your local Postgres
npm run dev            # starts Express + Socket.io on http://localhost:4000
```

### 2) Client

```bash
cd client
npm install
npm run dev            # starts Vite on http://localhost:5173
```

## Notes

- Email verification and forgot password both use OTP sent via Nodemailer.
- If SMTP is not configured, the OTP content is logged in the server console (dev fallback).
- Run **`npm run db:migrate`** after pulling changes that add SQL files under `server/sql/`.
