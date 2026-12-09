import jwt from "jsonwebtoken";
import { Server } from "socket.io";
import type { Server as HttpServer } from "http";
import { logger } from "./logger.js";

let io: Server | null = null;

export function initSocket(httpServer: HttpServer): Server {
  io = new Server(httpServer, {
    cors: {
      origin: "*",
      methods: ["GET", "POST"],
    },
  });

  // Cada persona entra a su propia sala con su sesión. Así los avisos le llegan
  // al instante y solo a ella.
  io.use((socket, next) => {
    const token = typeof socket.handshake.auth?.token === "string" ? socket.handshake.auth.token : "";
    if (!token) return next(new Error("Token requerido"));
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET || "default_secret") as { id: number };
      socket.data.userId = decoded.id;
      next();
    } catch {
      next(new Error("Token inválido"));
    }
  });

  io.on("connection", (socket) => {
    void socket.join(`user:${socket.data.userId}`);
    logger.info({ socketId: socket.id }, "Socket.io client connected");
    socket.on("disconnect", () => {
      logger.info({ socketId: socket.id }, "Socket.io client disconnected");
    });
  });

  return io;
}

export function getIO(): Server | null {
  return io;
}

// Avisa a las personas indicadas (sus pantallas abiertas) que algo cambió.
// Nunca debe romper la operación que lo origina.
export function emitirAUsuarios(userIds: number[], evento: string, datos?: unknown) {
  try {
    if (!io || userIds.length === 0) return;
    for (const id of new Set(userIds)) io.to(`user:${id}`).emit(evento, datos);
  } catch {
    // sin tiempo real, la app sigue consultando cada tanto
  }
}
