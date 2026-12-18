export type Role = "Admin" | "Staff";
export function employeeRole(groups: unknown): Role | undefined {
  if (!Array.isArray(groups)) return;
  const admin = groups.includes("Admin"),
    staff = groups.includes("Staff");
  if (admin !== staff) return admin ? "Admin" : "Staff";
}

export type Admission = "OPEN" | "PAUSED" | "CLOSED" | "ARCHIVED";
export interface Service {
  serviceId: string;
  publicServiceId: string;
  name: string;
  description: string;
  defaultServiceSeconds: number;
  status: Admission;
  version: number;
  lastCounter: number;
  children: number;
  liveTickets: number;
}
export interface Counter {
  serviceId: string;
  counterId: string;
  label: string;
  ordinal: number;
  status: Admission;
  assignedStaffSub?: string;
  suspended?: boolean;
  currentTicketId?: string;
  waitingCount: number;
  lastNumber: number;
  version: number;
}
export interface Assignment {
  serviceId: string;
  counterId: string;
  staffSub: string;
  staffVersion: number;
  version: number;
}
export interface StaffProfile {
  sub: string;
  employeeCode: string;
  displayName: string;
  workEmail: string;
  login: string;
  phone?: string;
  status: "ACTIVE" | "DISABLED" | "ARCHIVED";
  assignedCounterId?: string;
  assignedServiceId?: string;
  version: number;
}
export interface WaitEstimate {
  estimatedAt: string;
  peopleAhead: number;
  waitSeconds: number | null;
  basis: string;
  uncertain: boolean;
}
export interface CounterSummary {
  counterId: string;
  label: string;
  waitingCount: number;
  unavailable?: string;
  estimate: WaitEstimate;
}
export interface PublicService {
  publicServiceId: string;
  company: string;
  name: string;
  description: string;
  counters: CounterSummary[];
  cursor?: string;
}
export const transitions = {
  WAITING: ["CALLED", "CANCELLED"],
  CALLED: ["IN_SERVICE", "NO_SHOW"],
  IN_SERVICE: ["COMPLETED"],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
} as const;
export type State = keyof typeof transitions;
export const live = (status: State) => transitions[status].length > 0;
export interface GuestTicket {
  ticketId: string;
  counterId: string;
  label: string;
  displayNumber: string;
  version: number;
  status: State;
  updatedAt: string;
  estimate?: WaitEstimate;
}
export interface CounterSnapshot {
  service: Service;
  counter: Counter;
  current: GuestTicket | null;
  noShowAt?: string;
  waitedSeconds?: number;
}
export interface Page<T> {
  items: T[];
  cursor?: string;
}
