import { createHash } from 'node:crypto';

export const CONSENT_LABEL =
    'I agree that my details may be saved and used to contact me, as described in the privacy notice.';

// The lead form stays unavailable until the owner says who to contact about privacy
// and how long details are kept. Both appear in the notice that visitors agree to.
export function privacyConfig(env) {
    const contact = env.PRIVACY_CONTACT?.trim();
    const days = Number(env.RETENTION_DAYS);
    if (!contact || contact.length > 200 || !Number.isInteger(days) || days < 1 || days > 3650) return null;

    const notice = [
        'What is collected: the details you type below. When you open this link, the scan is also recorded: time, device type, operating system, browser, approximate city and country, and a coded visitor ID made from your IP address. Your full IP address is not saved with the scan.',
        'Why: so the owner of this QR code can see who responded and contact you.',
        `How long: the details you type are kept for ${days} days and then deleted. Scan records are kept until the QR code is deleted.`,
        'Where: with the hosting and database providers that run this service, which may be outside your country.',
        `Your choices: to see, correct or delete your details, or to withdraw your consent, contact ${contact}.`,
    ];
    // Changes whenever the wording a visitor agrees to changes.
    const version = createHash('sha256').update([...notice, CONSENT_LABEL].join('\n')).digest('hex').slice(0, 12);
    return { contact, days, notice, version };
}

// Each account is responsible for its own leads, so each has its own contact and period.
export const ownerPrivacy = (owner) =>
    privacyConfig({ PRIVACY_CONTACT: owner.privacy_contact, RETENTION_DAYS: owner.retention_days });

// Runs when the app is used (a new lead or a dashboard visit), not on a timer.
export async function deleteExpiredLeads(db, userId, privacy) {
    if (!privacy) return;
    await db.query(
        `DELETE FROM leads WHERE consented_at < now() - make_interval(days => $2::int)
         AND link_id IN (SELECT id FROM links WHERE user_id = $1)`,
        [userId, privacy.days],
    );
}
