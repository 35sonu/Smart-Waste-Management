export type Role = "household" | "collector" | "admin";

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  referralCode: string;
  streakDays: number;
  createdAt: string;
  isActive: boolean;
  area: { id: string; name: string } | null;
  level: { id: string; name: string } | null;
}

export interface Area {
  id: string;
  name: string;
  city: string;
}
