export const roles = ['admin', 'agent', 'viewer'] as const;
export type Role = (typeof roles)[number];
export const statuses = ['open', 'in_progress', 'resolved', 'closed'] as const;
export type Status = (typeof statuses)[number];
export const priorities = ['low', 'medium', 'high', 'urgent'] as const;
export type Priority = (typeof priorities)[number];
export const transitions: Record<Status, readonly Status[]> = {
  open: ['in_progress', 'resolved'],
  in_progress: ['open', 'resolved'],
  resolved: ['open', 'closed'],
  closed: [],
};
export interface User {
  id: string;
  orgId: string;
  name: string;
  email: string;
  role: Role;
}
export interface Organization {
  id: string;
  name: string;
  emailDomain?: string | null;
}
export type Assignee = Pick<User, 'id' | 'name' | 'role'>;
export interface Ticket {
  id: string;
  orgId: string;
  title: string;
  description: string;
  status: Status;
  priority: Priority;
  assigneeId: string | null;
  assigneeName: string | null;
  createdById: string;
  creatorName: string;
  createdAt: string;
  updatedAt: string;
  firstResponseAt: string | null;
  overdue: boolean;
  overdueAt: string | null;
  commentCount: number;
}
export interface Comment {
  id: string;
  ticketId: string;
  orgId: string;
  authorId: string;
  authorName: string;
  authorRole: 'admin' | 'agent';
  body: string;
  createdAt: string;
}
export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}
export interface DeskEvent {
  id: string;
  orgId: string;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
  ticketTitle?: string | null;
}
export interface Notification {
  id: string;
  ticketId: string;
  title: string;
  priority: Priority;
  createdAt: string;
}
export interface EventSnapshot {
  events: DeskEvent[];
  notifications: Notification[];
  cursor: string;
}
export interface Stats {
  total: number;
  open: number;
  in_progress: number;
  resolved: number;
  closed: number;
  overdue: number;
  mine: number;
  responseTargetSeconds: number;
}
