import nodemailer from 'nodemailer';
import { env } from '../env.js';
const transport = env.SMTP_HOST && env.SMTP_FROM
    ? nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE,
        requireTLS: !env.SMTP_SECURE,
        ...(env.SMTP_USER && env.SMTP_PASS ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } } : {}),
        tls: { minVersion: 'TLSv1.2' },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
    })
    : null;
export async function sendPasswordResetEmail(to, resetUrl) {
    if (!transport || !env.SMTP_FROM) {
        if (env.NODE_ENV !== 'development')
            throw new Error('Password reset email delivery is not configured.');
        console.info('Development-only password reset link:', resetUrl);
        return;
    }
    const htmlResetUrl = resetUrl.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    await transport.sendMail({
        from: env.SMTP_FROM,
        to,
        subject: 'Reset your Akai School password',
        text: `We received a request to reset your password. This link expires in 30 minutes and can be used once:\n\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`,
        html: `<p>We received a request to reset your password.</p><p><a href="${htmlResetUrl}">Reset your password</a></p><p>This link expires in 30 minutes and can be used once. If you did not request this, you can ignore this email.</p>`,
    });
}
