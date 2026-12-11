const nodemailer = require('nodemailer');

let cachedTransporter = null;

/**
 * Escapes HTML special characters to prevent markup injection in email bodies.
 */
function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Builds or returns a cached Nodemailer SMTP transporter from environment configuration.
 */
function getTransporter() {
    const host = process.env.SMTP_HOST;
    const port = Number(process.env.SMTP_PORT) || 587;
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;

    if (!host || !user || !pass) {
        throw new Error('SMTP configuration is incomplete. Please set SMTP_HOST, SMTP_USER, and SMTP_PASS.');
    }

    if (!cachedTransporter) {
        cachedTransporter = nodemailer.createTransport({
            host,
            port,
            secure: port === 465,
            auth: {
                user,
                pass,
            },
        });
    }

    return cachedTransporter;
}

/**
 * Sends a 6-digit Forgot Password OTP email via configured SMTP relay.
 */
async function sendForgotPasswordOtpEmail({ to, recipientName, username, otp, expiryMinutes = 10 }) {
    const transporter = getTransporter();
    const fromEmail = process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER;
    const fromName = process.env.SMTP_FROM_NAME || 'FCO Security';

    const safeName = escapeHtml(recipientName || username || 'User');
    const safeUsername = escapeHtml(username || '');
    const safeOtp = escapeHtml(otp);

    const subject = 'Password Reset OTP - FCO Security';
    const text = [
        `Hello ${recipientName || username || 'User'},`,
        '',
        `We received a request to reset the password for your account (${username || ''}).`,
        `Your One-Time Password (OTP) is: ${otp}`,
        '',
        `This OTP will expire in ${expiryMinutes} minutes. Do not share this code with anyone.`,
        'If you did not request a password reset, please ignore this email or contact your administrator.',
    ].join('\n');

    const html = `
        <div style="font-family: Arial, Helvetica, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 8px; background: #ffffff; color: #1f2937;">
            <h2 style="margin: 0 0 16px; color: #003366; font-size: 20px;">Password Reset Request</h2>
            <p style="margin: 0 0 12px; font-size: 14px; line-height: 1.5;">
                Hello <strong>${safeName}</strong>,
            </p>
            <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.5;">
                We received a request to reset the password for your account${safeUsername ? ` (<strong>${safeUsername}</strong>)` : ''}.
                Use the following One-Time Password (OTP) to proceed:
            </p>
            <div style="margin: 20px 0; padding: 16px; background: #f3f6fb; border-radius: 6px; text-align: center;">
                <span style="font-size: 28px; font-weight: bold; letter-spacing: 6px; color: #003366;">${safeOtp}</span>
            </div>
            <p style="margin: 0 0 10px; font-size: 13px; color: #4b5563;">
                This OTP is valid for <strong>${expiryMinutes} minutes</strong>. For your security, do not share this code with anyone.
            </p>
            <p style="margin: 0; font-size: 12px; color: #6b7280;">
                If you did not request a password reset, you can safely ignore this email or contact your system administrator.
            </p>
        </div>
    `;

    return transporter.sendMail({
        from: `"${fromName}" <${fromEmail}>`,
        to,
        subject,
        text,
        html,
    });
}

module.exports = {
    sendForgotPasswordOtpEmail,
};
