export type Student = {
  id: string;
  admissionNumber: string;
  firstName: string;
  lastName: string;
  status?: string;
  section?: { name: string; class: { name: string } };
};

export type SchoolMembershipSummary = {
  id: string;
  name: string;
  role: string;
};

export type Me = {
  user: { id: string; name: string; email: string };
  schools: SchoolMembershipSummary[];
  activeSchoolId: string | null;
  role: string | null;
  csrfToken?: string;
};

export type UpcomingEvent = {
  id: string;
  module: string;
  tab: string;
  label: string;
  title: string;
  date: string;
};

export type Dashboard = {
  students: number;
  attendance: { present: number; totalMarked: number; percentage: number | null };
  feesToday: string | null;
  classes: number;
  upcomingEvents?: UpcomingEvent[];
};

export type SchoolClass = {
  id: string;
  name: string;
  sections: Array<{ id: string; name: string }>;
};

export type RosterStudent = {
  id: string;
  admissionNumber: string;
  firstName: string;
  lastName: string;
  status: 'present' | 'absent' | 'late' | 'half_day' | 'on_leave' | 'excused';
};

export type Invoice = {
  id: string;
  number: string;
  description: string;
  amount: string;
  dueDate: string;
  status: string;
  student: { firstName: string; lastName: string; admissionNumber: string };
  paid: string;
};

export type InvoiceSummary = {
  totalInvoices: number;
  outstandingTotal: string;
};

export type SchoolSettings = {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  currency: string;
  board: string | null;
  affiliationCode: string | null;
  principalName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  address: string | null;
  academicYear: string;
  workingDays: 'Mon-Fri' | 'Mon-Sat';
  invoicePrefix: string;
  receiptPrefix: string;
  receiptNote: string | null;
};

export type WorkspaceKey =
  | 'staff'
  | 'timetable'
  | 'examinations'
  | 'homework'
  | 'accounting'
  | 'library'
  | 'transport'
  | 'hostel'
  | 'messages'
  | 'website';

export type WorkspaceField = {
  key: string;
  label: string;
  type?: 'text' | 'email' | 'tel' | 'date' | 'time' | 'number' | 'select' | 'textarea';
  required?: boolean;
  options?: string[];
  placeholder?: string;
};

export type WorkspaceRecord = {
  id: string;
  module: string;
  title: string;
  fields: Record<string, string | number | boolean>;
  createdAt: string;
  updatedAt: string;
};
