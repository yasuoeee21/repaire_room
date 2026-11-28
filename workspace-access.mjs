import { randomBytes } from "node:crypto";

const lifetime = 12 * 60 * 60;
const cookieName = "repair_session";
const cookie = (token, age) => `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}`;
const readToken = (req) => req.headers.cookie?.match(/(?:^|;\s*)repair_session=([a-f0-9]{64})(?:;|$)/)?.[1];

export function workspaceSessions() {
  const sessions = new Map();
  return {
    read(req) {
      const token = readToken(req);
      const session = sessions.get(token);
      if (!session) return null;
      if (session.expires > Date.now()) return session.identity;
      sessions.delete(token);
      return null;
    },
    start(req, res, identity) {
      sessions.delete(readToken(req));
      const now = Date.now();
      for (const [token, session] of sessions) if (session.expires <= now) sessions.delete(token);
      const token = randomBytes(32).toString("hex");
      sessions.set(token, { identity, expires: now + lifetime * 1000 });
      res.setHeader("Set-Cookie", cookie(token, lifetime));
    },
    end(req, res) {
      sessions.delete(readToken(req));
      res.setHeader("Set-Cookie", cookie("", 0));
    },
  };
}

export function loginChoices(db) {
  return {
    rooms: db.prepare("SELECT id FROM rooms ORDER BY id").all().map(({ id }) => id),
    technicians: db.prepare("SELECT name FROM technicians ORDER BY building, name").all().map(({ name }) => name),
  };
}

export function selectIdentity(db, input) {
  if (input?.role === "manager") return { role: "manager" };
  if (input?.role === "tenant" && typeof input.roomId === "string" &&
      db.prepare("SELECT 1 FROM rooms WHERE id=?").get(input.roomId)) return { role: "tenant", roomId: input.roomId };
  if (input?.role === "technician" && typeof input.technician === "string" &&
      db.prepare("SELECT 1 FROM technicians WHERE name=?").get(input.technician)) {
    return { role: "technician", name: input.technician };
  }
  return null;
}
