/**
 * First launch announcement for the Public Beta. Served to the admin email
 * page as an editable prefill.
 */

export const LAUNCH_SUBJECT = "🚀 DraftIQu Public Beta is Live — Become a Founder";

export const LAUNCH_HTML = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background-color:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1a202c;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f5f7;padding:24px 0;">
    <tr><td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border-radius:8px;overflow:hidden;">
        <tr>
          <td style="background-color:#0f172a;padding:28px 32px;">
            <h1 style="margin:0;color:#ffffff;font-size:22px;">DraftIQu Public Beta is Live</h1>
          </td>
        </tr>
        <tr>
          <td style="padding:32px;">
            <p style="font-size:15px;line-height:1.6;margin:0 0 16px;">
              DraftIQu is officially open to everyone. Four tools are ready for your 2026 season:
            </p>
            <ul style="font-size:15px;line-height:1.8;margin:0 0 20px;padding-left:20px;">
              <li><strong>Redraft Assistant</strong> — live draft-room guidance built around your league settings.</li>
              <li><strong>Best Ball Assistant</strong> — pick-by-pick recommendations tuned for best ball formats.</li>
              <li><strong>Season Predictor</strong> — projected records and playoff odds for every NFL team.</li>
              <li><strong>Trade Calculator</strong> — market-based values to judge any trade in seconds.</li>
            </ul>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;margin:0 0 20px;">
              <tr>
                <td style="padding:20px 24px;">
                  <h2 style="margin:0 0 8px;font-size:17px;color:#0c4a6e;">The Founder Program</h2>
                  <p style="font-size:14px;line-height:1.6;margin:0 0 12px;">
                    Create an account before <strong>August 17, 2026 at 12:00 PM Eastern</strong> and you become a Founder:
                  </p>
                  <ul style="font-size:14px;line-height:1.7;margin:0;padding-left:20px;">
                    <li>Lifetime Premium — every premium feature, forever</li>
                    <li>Never pay a cent</li>
                    <li>A Founder badge on your account</li>
                    <li>Early access to future tools</li>
                  </ul>
                </td>
              </tr>
            </table>
            <p style="font-size:15px;line-height:1.6;margin:0 0 16px;">
              While you're in: try every tool, report the bugs you hit, and tell us what to build next — the Feedback button is on every page. And if you know someone who drafts, send them a link before Founder registration closes. Anyone who signs up before the deadline gets Founder status too.
            </p>
            <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
              <tr>
                <td style="background-color:#2563eb;border-radius:6px;">
                  <a href="https://bestballdraftassistant.com" style="display:inline-block;padding:12px 28px;color:#ffffff;font-size:15px;font-weight:bold;text-decoration:none;">Open DraftIQu</a>
                </td>
              </tr>
            </table>
            <p style="font-size:15px;line-height:1.6;margin:0;">
              Thank you for being here at the start. Every draft you run and every note you send shapes what DraftIQu becomes.
            </p>
          </td>
        </tr>
        <tr>
          <td style="padding:20px 32px;background-color:#f8fafc;border-top:1px solid #e2e8f0;">
            <p style="font-size:12px;color:#64748b;margin:0;">
              You're receiving this because you have a DraftIQu account.
            </p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
