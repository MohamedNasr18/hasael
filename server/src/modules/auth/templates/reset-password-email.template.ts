import { fileURLToPath } from 'node:url';

const HEADER_CID = 'hasael-reset-header@hasael';
const FOOTER_CID = 'hasael-reset-footer@hasael';

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      case "'": return '&#39;';
      default: return character;
    }
  });
}

function expirationText(ttlMs: number): string {
  for (const [unit, size] of [['day', 86_400_000], ['hour', 3_600_000], ['minute', 60_000], ['second', 1000]] as const) {
    if (ttlMs >= size && ttlMs % size === 0) {
      const count = ttlMs / size;
      return `This link expires in ${count} ${unit}${count === 1 ? '' : 's'}.`;
    }
  }
  return 'This link expires after a limited time.';
}

export function buildResetPasswordEmailTemplate(resetUrl: string, ttlMs = 3_600_000) {
  const url = new URL(resetUrl);
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Invalid password reset URL protocol.');
  }
  const safeUrl = escapeHtml(url.toString());
  const expiry = expirationText(ttlMs);
  const subject = 'Reset your HASAEL password';
  const text = [
    'We received a request to reset the password for your HASAEL account.',
    '',
    `Reset your password: ${url.toString()}`,
    '',
    expiry,
    'If you did not request a password reset, you can safely ignore this email.',
    '',
    'HASAEL | حصائل — Agricultural investment and land management platform',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en" dir="ltr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${subject}</title></head>
<body style="margin:0;padding:0;background-color:#f3eee3;font-family:Arial,Helvetica,sans-serif;color:#20392d;">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;mso-hide:all;">Choose a new password for your HASAEL account.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#f3eee3" style="background-color:#f3eee3;"><tr><td align="center" style="padding:12px 8px;">
<!--[if mso]><table role="presentation" width="900" align="center" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#fbf7ef" style="width:100%;max-width:900px;background-color:#fbf7ef;border:1px solid #d7c18b;border-radius:14px;border-collapse:separate;overflow:hidden;">
<tr><td align="center" bgcolor="#f2e5c7"><img src="cid:${HEADER_CID}" width="898" alt="HASAEL" style="display:block;width:100%;max-width:898px;height:auto;border:0;border-radius:13px 13px 0 0;color:#174d32;font-size:18px;"></td></tr>
<tr><td align="center" style="padding:20px 18px 16px;border-top:3px solid #c6a15b;">
<h1 style="margin:0 0 9px;color:#124d32;font-size:28px;line-height:1.25;font-weight:700;">Reset your password</h1>
<p style="margin:0 0 6px;color:#42514a;font-size:15px;line-height:1.5;">We received a request to reset the password for your HASAEL account.</p>
<p style="margin:0 0 16px;color:#164e34;font-size:14px;line-height:1.5;font-weight:700;">${expiry}</p>
<table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center" width="100%" style="max-width:360px;"><tr><td align="center" bgcolor="#1b5e3c" style="background-color:#1b5e3c;border-radius:9px;mso-padding-alt:12px 18px;"><a href="${safeUrl}" style="display:block;border:1px solid #1b5e3c;border-radius:9px;padding:12px 18px;background-color:#1b5e3c;color:#ffffff;font-size:16px;font-weight:700;line-height:22px;text-decoration:none;mso-padding-alt:0;">Reset password</a></td></tr></table>
<p style="margin:10px 0 0;color:#58645b;font-size:13px;line-height:1.5;">If the button does not work, <a href="${safeUrl}" style="color:#175337;text-decoration:underline;">open the password reset link</a>.</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:14px;"><tr><td style="border-top:1px solid #dbcba7;font-size:1px;line-height:1px;">&nbsp;</td></tr></table>
<p style="margin:10px 0 0;color:#58645b;font-size:13px;line-height:1.5;">If you did not request a password reset, you can safely ignore this email.</p>
</td></tr>
<tr><td bgcolor="#fbf7ef"><img src="cid:${FOOTER_CID}" width="898" alt="" style="display:block;width:100%;max-width:898px;height:auto;border:0;"></td></tr>
<tr><td align="center" bgcolor="#1b4d33" style="background-color:#1b4d33;padding:9px 12px 11px;border-radius:0 0 13px 13px;color:#ffffff;"><p style="margin:0 0 3px;font-size:15px;font-weight:bold;color:#ffffff;">HASAEL | حصائل</p><p style="margin:0;font-size:12px;line-height:1.4;color:#f0e5ca;">Agricultural investment and land management platform</p></td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>`;

  const attachments = [
    { filename: 'hasael-email-header.jpg', path: fileURLToPath(new URL('../assets/hasael-email-header.jpg', import.meta.url)), cid: HEADER_CID, contentType: 'image/jpeg', contentDisposition: 'inline' as const },
    { filename: 'hasael-email-footer.jpg', path: fileURLToPath(new URL('../assets/hasael-email-footer.jpg', import.meta.url)), cid: FOOTER_CID, contentType: 'image/jpeg', contentDisposition: 'inline' as const },
  ];
  return { subject, text, html, attachments };
}
