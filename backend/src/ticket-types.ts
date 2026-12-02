export const TICKET_STATUSES = ['open', 'in_progress', 'resolved', 'closed'] as const;
export const TICKET_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];
export const TICKET_TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  open: ['in_progress', 'resolved'],
  in_progress: ['open', 'resolved'],
  resolved: ['open', 'closed'],
  closed: [],
};

export interface Ticket {
  id: string;
  orgId: string;
  title: string;
  description: string;
  status: TicketStatus;
  priority: TicketPriority;
  assigneeId: string | null;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
  firstResponseAt: Date | null;
  overdue: boolean;
  overdueAt: Date | null;
  assigneeName: string | null;
  creatorName: string;
  commentCount: number;
}

export interface TicketComment {
  id: string;
  orgId: string;
  ticketId: string;
  authorId: string;
  authorName: string;
  authorRole: 'admin' | 'agent';
  body: string;
  createdAt: Date;
}
