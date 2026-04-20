import http from "http";
import express from "express";
import cors from "cors";
import { env } from "./config/env.js";
import { connectRedis } from "./config/redis.js";
import { initSocket } from "./socket/index.js";
import authRoutes from "./routes/auth.js";
import userRoutes from "./routes/users.js";
import friendRoutes from "./routes/friends.js";
import chatRoutes from "./routes/chats.js";
import { createMessagesRouter } from "./routes/messages.js";

const app = express();
const server = http.createServer(app);

app.use(
  cors({
    origin: env.clientOrigin
  })
);
app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/friends", friendRoutes);
app.use("/api/chats", chatRoutes);

const io = initSocket(server);
app.use("/api/messages", createMessagesRouter(io));

connectRedis().then((client) => {
  if (client) {
    console.log("Redis connected");
  } else {
    console.log("Redis not connected, continuing without it");
  }
});

server.listen(env.port, () => {
  console.log(`Server running on http://localhost:${env.port}`);
});
