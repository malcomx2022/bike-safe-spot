import { test, expect } from '@playwright/test';
import { signup, createApprovedConcierge, createPaidReservation, moveReservationStart, login, apiCall, ADMIN_CODE } from './helpers';

// Parcours de l'hôte depuis son agenda (DECISIONS_JURIDIQUES § 1-2) : non-présentation
// après deux tentatives de contact tracées, annulation d'une réservation payée avec la
// pénalité annoncée avant puis retrouvée dans « Mes revenus ».

const HOUR = 3_600_000;

test("agenda de l'hôte : contacts tracés, non-présentation, annulation et pénalité", async ({ page }) => {
  const admin = await signup('admin', { adminCode: ADMIN_CODE });
  const owner = await signup('owner');
  const site = await createApprovedConcierge(admin, owner, {
    name: `E2EH${Date.now()}`, address: '1 rue de l’Hôte', city: 'Lyon', postal_code: '69001',
    hourly_rate: 2, daily_rate: 15, capacity: 5,
  });
  // Les deux créneaux chevauchent « maintenant » : ils figurent dans le jour affiché par défaut.
  // L'API refuse un début passé : on réserve dans le futur, puis on recule le créneau en base.
  const now = Date.now();
  const later = new Date(now + 48 * HOUR);
  const absent = await signup('cyclist', { fullName: 'Alice Absente' });
  const noShow = await createPaidReservation(absent, site.id, later, new Date(later.getTime() + 5 * HOUR));
  moveReservationStart(noShow.id, new Date(now - 3 * HOUR));
  const late = await signup('cyclist', { fullName: 'Bruno Annulé' });
  const cancelled = await createPaidReservation(late, site.id, later, new Date(later.getTime() + 4 * HOUR));
  moveReservationStart(cancelled.id, new Date(now - HOUR));

  await login(page, owner.email);
  await page.goto('/owner/agenda');

  // Non-présentation : impossible tant que deux tentatives de contact ne sont pas tracées.
  const declare = page.getByRole('button', { name: 'Déclarer la non-présentation de Alice Absente' });
  await expect(declare).toBeDisabled();
  const aliceRow = page.locator('div.rounded-md.border').filter({ has: declare });
  await expect(aliceRow.getByText(/Tentatives de contact : 0\/2/)).toBeVisible();

  const trace = page.getByRole('button', { name: 'Tracer une tentative de contact de Alice Absente' });
  await trace.click();
  let dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Tracer la tentative' }).click(); // email, par défaut
  await expect(dialog).toBeHidden();
  await expect(aliceRow.getByText(/Tentatives de contact : 1\/2/)).toBeVisible();

  await trace.click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Moyen de contact' }).click();
  await page.getByRole('option', { name: 'Appel téléphonique' }).click();
  await dialog.getByLabel('Note (facultatif)').fill('Messagerie');
  await dialog.getByRole('button', { name: 'Tracer la tentative' }).click();
  await expect(aliceRow.getByText(/Tentatives de contact : 2\/2\./)).toBeVisible();

  await expect(declare).toBeEnabled();
  await declare.click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Ce que vous avez constaté').fill('Place vide, aucune nouvelle');
  await dialog.getByRole('button', { name: 'Déclarer la non-présentation' }).click();
  await expect(page.getByText('Non-présentation enregistrée', { exact: true })).toBeVisible();

  const ownerList = async () =>
    (await apiCall(`/reservations?scope=owner&concierge_id=${site.id}`, owner.token)) as Array<Record<string, unknown>>;
  const closed = (await ownerList()).find((r) => r.id === noShow.id);
  expect(closed).toMatchObject({ status: 'cancelled', cancellation_reason: 'no_show', payment_status: 'partially_refunded' });
  const contacts = await apiCall(`/reservations/${noShow.id}/contact-attempts`, owner.token);
  expect(contacts.map((c: { channel: string }) => c.channel)).toEqual(['email', 'phone']);

  // Annulation d'une réservation payée : la pénalité est annoncée avant de confirmer.
  await page.getByRole('button', { name: 'Annuler la réservation de Bruno Annulé' }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/pénalité de 10,00\s€/)).toBeVisible();
  await dialog.getByLabel("Motif de l'annulation").fill('Fermeture exceptionnelle');
  await dialog.getByRole('button', { name: 'Annuler la réservation', exact: true }).click();
  // Le toast est doublé par sa région aria-live : le texte figure deux fois dès l'annonce.
  await expect(page.getByText(/Pénalité de 10,00\s€ déduite de vos prochains versements/).first()).toBeVisible();

  const refunded = (await ownerList()).find((r) => r.id === cancelled.id);
  expect(refunded).toMatchObject({ status: 'cancelled', payment_status: 'refunded' });

  // « Mes revenus » : la pénalité figure, à régler en ligne ou à déduire des versements.
  await page.goto('/owner/commissions');
  await expect(page.getByText("Pénalités d'annulation")).toBeVisible();
  await expect(page.locator('div.rounded-lg.border').filter({ hasText: /10,00\s€/ }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Régler en ligne' })).toBeVisible();
});
