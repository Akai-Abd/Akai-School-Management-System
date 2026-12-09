import { z } from 'zod';
export declare const attendanceStatusSchema: z.ZodEnum<["present", "absent", "late", "half_day", "on_leave", "excused"]>;
export declare const paymentMethodSchema: z.ZodEnum<["cash", "cheque", "demand_draft", "bank_transfer", "upi", "card_pos"]>;
export declare const studentCreateSchema: z.ZodObject<{
    admissionNumber: z.ZodString;
    firstName: z.ZodString;
    lastName: z.ZodDefault<z.ZodString>;
    dateOfBirth: z.ZodOptional<z.ZodString>;
    gender: z.ZodDefault<z.ZodEnum<["female", "male", "other", "unspecified"]>>;
    classId: z.ZodString;
    sectionId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    admissionNumber: string;
    firstName: string;
    lastName: string;
    gender: "female" | "male" | "other" | "unspecified";
    classId: string;
    sectionId: string;
    dateOfBirth?: string | undefined;
}, {
    admissionNumber: string;
    firstName: string;
    classId: string;
    sectionId: string;
    lastName?: string | undefined;
    dateOfBirth?: string | undefined;
    gender?: "female" | "male" | "other" | "unspecified" | undefined;
}>;
export declare const attendanceBatchSchema: z.ZodEffects<z.ZodObject<{
    date: z.ZodString;
    sectionId: z.ZodString;
    entries: z.ZodArray<z.ZodObject<{
        studentId: z.ZodString;
        status: z.ZodEnum<["present", "absent", "late", "half_day", "on_leave", "excused"]>;
        note: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        status: "present" | "absent" | "late" | "half_day" | "on_leave" | "excused";
        studentId: string;
        note?: string | undefined;
    }, {
        status: "present" | "absent" | "late" | "half_day" | "on_leave" | "excused";
        studentId: string;
        note?: string | undefined;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    sectionId: string;
    entries: {
        status: "present" | "absent" | "late" | "half_day" | "on_leave" | "excused";
        studentId: string;
        note?: string | undefined;
    }[];
    date: string;
}, {
    sectionId: string;
    entries: {
        status: "present" | "absent" | "late" | "half_day" | "on_leave" | "excused";
        studentId: string;
        note?: string | undefined;
    }[];
    date: string;
}>, {
    sectionId: string;
    entries: {
        status: "present" | "absent" | "late" | "half_day" | "on_leave" | "excused";
        studentId: string;
        note?: string | undefined;
    }[];
    date: string;
}, {
    sectionId: string;
    entries: {
        status: "present" | "absent" | "late" | "half_day" | "on_leave" | "excused";
        studentId: string;
        note?: string | undefined;
    }[];
    date: string;
}>;
export declare const paymentCreateSchema: z.ZodObject<{
    studentId: z.ZodString;
    amount: z.ZodNumber;
    method: z.ZodEnum<["cash", "cheque", "demand_draft", "bank_transfer", "upi", "card_pos"]>;
    reference: z.ZodOptional<z.ZodString>;
    receivedAt: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    studentId: string;
    amount: number;
    method: "cash" | "cheque" | "demand_draft" | "bank_transfer" | "upi" | "card_pos";
    reference?: string | undefined;
    receivedAt?: string | undefined;
}, {
    studentId: string;
    amount: number;
    method: "cash" | "cheque" | "demand_draft" | "bank_transfer" | "upi" | "card_pos";
    reference?: string | undefined;
    receivedAt?: string | undefined;
}>;
export type StudentCreate = z.infer<typeof studentCreateSchema>;
export type AttendanceBatch = z.infer<typeof attendanceBatchSchema>;
export type PaymentCreate = z.infer<typeof paymentCreateSchema>;
export declare const apiErrorSchema: z.ZodObject<{
    code: z.ZodString;
    message: z.ZodString;
    details: z.ZodOptional<z.ZodUnknown>;
    requestId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    code: string;
    message: string;
    requestId: string;
    details?: unknown;
}, {
    code: string;
    message: string;
    requestId: string;
    details?: unknown;
}>;
//# sourceMappingURL=index.d.ts.map