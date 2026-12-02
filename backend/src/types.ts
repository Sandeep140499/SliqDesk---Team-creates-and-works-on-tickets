export type Role = 'admin' | 'agent' | 'viewer';

export interface Organization {
  id: string;
  name: string;
  emailDomain?: string | null;
}

export interface User {
  id: string;
  orgId: string;
  name: string;
  email: string;
  role: Role;
}
