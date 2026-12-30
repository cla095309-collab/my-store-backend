
function getFrontendUrl(): string {
  return (
    process.env.FRONTEND_URL ?? 'http://localhost:4200'
  ).replace(/\/$/, '');
}

async function sendEmail(
  to: string,
  subject: string,
  text: string,
  html: string
): Promise<void> {
  const apiKey = process.env.BREVO_API_KEY;
  const fromEmail = process.env.BREVO_FROM_EMAIL;
  const fromName = process.env.BREVO_FROM_NAME ?? 'VÉLORA COLLECTION';

  if (!apiKey || !fromEmail) {
    throw new Error('Brevo API configuration is missing');
  }

  const response = await fetch(
    'https://api.brevo.com/v3/smtp/email',
    {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'api-key': apiKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        sender: {
          name: fromName,
          email: fromEmail,
        },
        to: [{ email: to }],
        subject,
        textContent: text,
        htmlContent: html,
      }),
    }
  );

  if (!response.ok) {
    const errorBody = await response.text();

    throw new Error(
      `Brevo API error (${response.status}): ${errorBody}`
    );
  }
}

// ==================== EMAIL VERIFICATION ====================

export async function sendAdminEmailVerification(
  email: string,
  token: string
) {
  const verificationUrl =
    `${getFrontendUrl()}/verify-email?token=${encodeURIComponent(token)}`;

  await sendEmail(
    email,
    'Confirm your new admin email',
    `You requested to change your admin email.

Confirm your new email using this link:
${verificationUrl}

This link expires in 15 minutes.`,
    `
    <div style="font-family:Arial,sans-serif;max-width:500px;margin:auto">
      <h2>Confirm your new email</h2>

      <p>You requested to change your admin email address.</p>

      <p>Click below to confirm your new email:</p>

      <a href="${verificationUrl}"
         style="display:inline-block;padding:12px 22px;background:#111;color:#fff;text-decoration:none;border-radius:6px">
        Confirm Email
      </a>

      <p>This link expires in 15 minutes.</p>

      <p>If you did not request this change, you can ignore this email.</p>
    </div>
    `
  );
}

// ==================== PASSWORD RESET ====================

export async function sendAdminPasswordReset(
  email: string,
  token: string
) {
  const resetUrl =
    `${getFrontendUrl()}/reset-password?token=${encodeURIComponent(token)}`;

  await sendEmail(
    email,
    'Reset your admin password',
    `You requested to reset your admin password.

Reset your password using this link:
${resetUrl}

This link expires in 15 minutes.`,
    `
    <div style="font-family:Arial,sans-serif;max-width:500px;margin:auto">
      <h2>Reset your admin password</h2>

      <p>You requested a password reset for your admin account.</p>

      <p>Click below to choose a new password:</p>

      <a href="${resetUrl}"
         style="display:inline-block;padding:12px 22px;background:#111;color:#fff;text-decoration:none;border-radius:6px">
        Reset Password
      </a>

      <p>This link expires in 15 minutes.</p>

      <p>If you did not request this reset, you can ignore this email.</p>
    </div>
    `
  );
}

