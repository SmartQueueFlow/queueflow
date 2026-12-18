import type { GuestTicket, Service, State } from "../../../shared/v2";
import { waitingKey } from "../../storage/keys";
import { conflict, expiry } from "./http";
import { fifo, get, save, serviceKey, type Write } from "./store";

export interface Ticket {
  ticketId: string;
  serviceId: string;
  counterId: string;
  guestDigest: string;
  sequence: number;
  displayNumber: string;
  status: State;
  version: number;
  joinedAt: string;
  enteredCounterAt: string;
  updatedAt: string;
  calledAt?: string;
  serviceStartedAt?: string;
  completedAt?: string;
  servedBy?: string;
  entryEstimate?: number;
}
export interface Reservation {
  version: number;
  activeTicketId?: string;
  latestTicketId: string;
  expires?: number;
}
export const ticketKey = (ticketId: string) => "VISIT#" + ticketId;
export const reservationKey = (sid: string, actor: string) =>
  "GUEST#" + sid + "#" + actor;
export function project(t: Ticket, label: string): GuestTicket {
  const { ticketId, counterId, displayNumber, status, version, updatedAt } = t;
  return {
    ticketId,
    counterId,
    displayNumber,
    status,
    version,
    updatedAt,
    label,
  };
}
export function enqueue(t: Ticket): Write {
  return {
    Put: {
      TableName: process.env.WAITING_TABLE!,
      Item: {
        ...waitingKey(fifo(t.counterId), t.sequence),
        ticketId: t.ticketId,
        enteredCounterAt: t.enteredCounterAt,
      },
      ConditionExpression: "attribute_not_exists(ticketNumber)",
    },
  };
}
export function dequeue(t: Ticket): Write {
  return {
    Delete: {
      TableName: process.env.WAITING_TABLE!,
      Key: waitingKey(fifo(t.counterId), t.sequence),
      ConditionExpression: "ticketId = :ticket",
      ExpressionAttributeValues: { ":ticket": t.ticketId },
    },
  };
}
export async function release(s: Service, t: Ticket) {
  const key = reservationKey(s.serviceId, t.guestDigest);
  const r = await get<Reservation>(key);
  conflict(s.liveTickets > 0 && r && r.activeTicketId === t.ticketId);
  // Application expiry only. A TTL delete must never race an active reservation.
  return [
    save(key, {
      version: r.version,
      latestTicketId: t.ticketId,
      expires: expiry(),
    }),
    save(serviceKey(s.serviceId), { ...s, liveTickets: s.liveTickets - 1 }),
  ];
}
