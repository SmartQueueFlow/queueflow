import { useId } from "react";
import type { Queue, Ticket, TicketStatus } from "../../shared/queue";
import styles from "./TicketCard.module.css";

interface TicketCardProps {
  queueName: Queue["name"];
  ticket: Ticket;
}

const states = {
  WAITING: {
    label: "Waiting",
    message: "Please wait for your number to be called.",
  },
  CALLED: { label: "Called", message: "Please go to the counter now." },
  COMPLETED: { label: "Completed", message: "Your visit is complete." },
  CANCELLED: {
    label: "Cancelled",
    message: "This ticket is no longer in the queue.",
  },
} satisfies Record<TicketStatus, { label: string; message: string }>;

export default function TicketCard({ queueName, ticket }: TicketCardProps) {
  const headingId = useId();
  const { label, message } = states[ticket.status];
  const { ahead } = ticket;

  return (
    <article aria-labelledby={headingId}>
      <div
        className={styles.card}
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <div className={styles.number}>
          Ticket <strong>{ticket.number}</strong>
        </div>
        <div className={styles.details}>
          <div className={styles.header}>
            <h3 id={headingId}>{queueName}</h3>
            <span className={styles.badge} data-status={ticket.status}>
              {label}
            </span>
          </div>
          <p>
            {ticket.status === "WAITING" && typeof ahead === "number" && (
              <strong>
                {ahead} {ahead === 1 ? "person" : "people"} ahead.{" "}
              </strong>
            )}
            {message}
          </p>
        </div>
      </div>
    </article>
  );
}
