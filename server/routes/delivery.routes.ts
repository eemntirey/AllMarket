import { Router, type Request } from 'express';
import type { UserRecord } from '../seedData';
import {
  ALLOWED_DELIVERY_STATUSES,
  ALLOWED_DRIVER_STATUSES,
  enrichDelivery,
  enrichDriver,
  enrichItinerary,
  enrichVehicle,
  filterByTenant,
  isActiveDeliveryStatus,
  isActiveDriverStatus,
  nextDeliveryStatus,
  normalizeDeliveryStatus,
  sanitizeCrudPayload,
  validateItineraryDates,
} from '../helpers';
import { state } from '../state';

export const deliveryRoutes = Router();

function nextId(list: Array<{ id?: number }>): number {
  return list.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
}

function getAuthUser(req: Request): UserRecord | undefined {
  return (req as Request & { authUser?: UserRecord }).authUser;
}

function findScopedItem(
  list: Array<Record<string, any>>,
  id: string,
  user?: UserRecord | null
): Record<string, any> | null {
  return filterByTenant(list, user).find((item) => String(item.id) === String(id)) || null;
}

deliveryRoutes.get('/livreurs/moi', (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ message: 'Authentification requise.' });
  const driver = state.livreurs.find((item) =>
    String(item.utilisateur_id) === String(user.id) ||
    (item.email && item.email.toLowerCase() === user.email.toLowerCase())
  );
  if (!driver) return res.status(404).json({ message: 'Aucun profil livreur associé.' });
  res.json({ livreur: enrichDriver(driver) });
});

deliveryRoutes.get('/livreurs/moi/livraisons', (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ message: 'Authentification requise.' });
  const driver = state.livreurs.find((item) =>
    String(item.utilisateur_id) === String(user.id) ||
    (item.email && item.email.toLowerCase() === user.email.toLowerCase())
  );
  if (!driver) return res.json({ livraisons: [], items: [], total: 0 });
  const list = state.livraisons
    .filter((item) => String(item.livreur_id) === String(driver.id))
    .map((item) => enrichDelivery(item, state.livreurs, state.vehicules, state.itineraires));
  res.json({ livraisons: list, items: list, total: list.length });
});

deliveryRoutes.get('/livreurs', (req, res) => {
  const list = filterByTenant(state.livreurs, getAuthUser(req)).map(enrichDriver);
  res.json({ livreurs: list, items: list, total: list.length });
});

deliveryRoutes.get('/livreurs/:id', (req, res) => {
  const item = findScopedItem(state.livreurs, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livreur introuvable.' });
  res.json(enrichDriver(item));
});

deliveryRoutes.post('/livreurs', (req, res) => {
  const user = getAuthUser(req);
  const payload = sanitizeCrudPayload(req.body);
  const statut = ALLOWED_DRIVER_STATUSES.has(String(payload.statut || '').toLowerCase())
    ? String(payload.statut).toLowerCase()
    : 'actif';
  const created = enrichDriver({
    ...payload,
    id: nextId(state.livreurs),
    statut,
    tenant_id: user?.tenant_id ?? 1,
    created_at: new Date().toISOString(),
  });
  state.livreurs.unshift(created);
  res.status(201).json(created);
});

deliveryRoutes.put('/livreurs/:id', (req, res) => {
  const item = findScopedItem(state.livreurs, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livreur introuvable.' });
  const payload = sanitizeCrudPayload(req.body);
  if (payload.statut !== undefined && !ALLOWED_DRIVER_STATUSES.has(String(payload.statut).toLowerCase())) {
    return res.status(400).json({ message: 'Statut de livreur invalide.' });
  }
  const index = state.livreurs.findIndex((candidate) => candidate.id === item.id);
  const updated = enrichDriver({
    ...item,
    ...payload,
    nom_complet: `${payload.prenom ?? item.prenom ?? ''} ${payload.nom ?? item.nom ?? ''}`.trim(),
    updated_at: new Date().toISOString(),
  });
  state.livreurs[index] = updated;
  res.json(updated);
});

deliveryRoutes.delete('/livreurs/:id', (req, res) => {
  const item = findScopedItem(state.livreurs, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livreur introuvable.' });
  const index = state.livreurs.findIndex((candidate) => candidate.id === item.id);
  const [removed] = state.livreurs.splice(index, 1);
  res.json({ deleted: true, item: removed });
});

deliveryRoutes.post('/livreurs/:id/associer-utilisateur', (req, res) => {
  const item = findScopedItem(state.livreurs, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livreur introuvable.' });
  const utilisateurId = Number(req.body?.utilisateur_id);
  if (!utilisateurId || Number.isNaN(utilisateurId)) {
    return res.status(400).json({ message: 'ID utilisateur valide requis.' });
  }
  const targetUser = state.users.find((user) => user.id === utilisateurId);
  if (!targetUser) return res.status(404).json({ message: `Utilisateur #${utilisateurId} introuvable.` });
  item.utilisateur_id = targetUser.id;
  item.updated_at = new Date().toISOString();
  res.json({ livreur: enrichDriver(item), message: 'Compte associé.' });
});

deliveryRoutes.get('/vehicules', (req, res) => {
  const list = filterByTenant(state.vehicules, getAuthUser(req)).map(enrichVehicle);
  res.json({ vehicules: list, items: list, total: list.length });
});

deliveryRoutes.get('/vehicules/:id', (req, res) => {
  const item = findScopedItem(state.vehicules, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Véhicule introuvable.' });
  res.json(enrichVehicle(item));
});

deliveryRoutes.post('/vehicules', (req, res) => {
  const user = getAuthUser(req);
  const payload = sanitizeCrudPayload(req.body);
  const created = enrichVehicle({
    ...payload,
    id: nextId(state.vehicules),
    statut: payload.statut || 'disponible',
    tenant_id: user?.tenant_id ?? 1,
    created_at: new Date().toISOString(),
  });
  state.vehicules.unshift(created);
  res.status(201).json(created);
});

deliveryRoutes.put('/vehicules/:id', (req, res) => {
  const item = findScopedItem(state.vehicules, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Véhicule introuvable.' });
  const payload = sanitizeCrudPayload(req.body);
  const index = state.vehicules.findIndex((candidate) => candidate.id === item.id);
  const plate = payload.plaque_immatriculation ?? payload.immatriculation ?? item.plaque_immatriculation ?? item.immatriculation ?? '';
  const charge = payload.capacite_charge !== undefined
    ? payload.capacite_charge
    : payload.capacite_kg !== undefined
      ? payload.capacite_kg
      : item.capacite_charge;
  const updated = enrichVehicle({
    ...item,
    ...payload,
    plaque_immatriculation: plate,
    immatriculation: plate,
    capacite_charge: charge,
    capacite_kg: charge,
    updated_at: new Date().toISOString(),
  });
  state.vehicules[index] = updated;
  res.json(updated);
});

deliveryRoutes.delete('/vehicules/:id', (req, res) => {
  const item = findScopedItem(state.vehicules, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Véhicule introuvable.' });
  const index = state.vehicules.findIndex((candidate) => candidate.id === item.id);
  const [removed] = state.vehicules.splice(index, 1);
  res.json({ deleted: true, item: removed });
});

deliveryRoutes.get('/itineraires', (req, res) => {
  const list = filterByTenant(state.itineraires, getAuthUser(req)).map((item) =>
    enrichItinerary(item, state.livreurs, state.vehicules)
  );
  res.json({ itineraires: list, items: list, total: list.length });
});

deliveryRoutes.get('/itineraires/:id', (req, res) => {
  const item = findScopedItem(state.itineraires, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Itinéraire introuvable.' });
  res.json(enrichItinerary(item, state.livreurs, state.vehicules));
});

deliveryRoutes.post('/itineraires', (req, res) => {
  const user = getAuthUser(req);
  const payload = sanitizeCrudPayload(req.body);
  const dateCheck = validateItineraryDates(payload.date_depart, payload.date_retour);
  if (!dateCheck.valid) return res.status(400).json({ message: dateCheck.message });
  const created = {
    ...payload,
    id: nextId(state.itineraires),
    statut: payload.statut || 'planifie',
    tenant_id: user?.tenant_id ?? 1,
    created_at: new Date().toISOString(),
  };
  state.itineraires.unshift(created);
  res.status(201).json(enrichItinerary(created, state.livreurs, state.vehicules));
});

deliveryRoutes.put('/itineraires/:id', (req, res) => {
  const item = findScopedItem(state.itineraires, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Itinéraire introuvable.' });
  const payload = sanitizeCrudPayload(req.body);
  const dateCheck = validateItineraryDates(
    payload.date_depart ?? item.date_depart,
    payload.date_retour ?? item.date_retour
  );
  if (!dateCheck.valid) return res.status(400).json({ message: dateCheck.message });
  const index = state.itineraires.findIndex((candidate) => candidate.id === item.id);
  const updated = {
    ...item,
    ...payload,
    livreur_nom: undefined,
    vehicule_plaque: undefined,
    updated_at: new Date().toISOString(),
  };
  state.itineraires[index] = updated;
  res.json(enrichItinerary(updated, state.livreurs, state.vehicules));
});

deliveryRoutes.delete('/itineraires/:id', (req, res) => {
  const item = findScopedItem(state.itineraires, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Itinéraire introuvable.' });
  const index = state.itineraires.findIndex((candidate) => candidate.id === item.id);
  const [removed] = state.itineraires.splice(index, 1);
  res.json({ deleted: true, item: removed });
});

deliveryRoutes.get('/livraisons/stats', (req, res) => {
  const scopedDeliveries = filterByTenant(state.livraisons, getAuthUser(req));
  const scopedDrivers = filterByTenant(state.livreurs, getAuthUser(req));
  const scopedVehicles = filterByTenant(state.vehicules, getAuthUser(req));
  const scopedRoutes = filterByTenant(state.itineraires, getAuthUser(req));
  res.json({
    total: scopedDeliveries.length,
    en_cours: scopedDeliveries.filter((item) => isActiveDeliveryStatus(item.statut)).length,
    livrees: scopedDeliveries.filter((item) => item.statut === 'livree').length,
    livreurs_actifs: scopedDrivers.filter((item) => isActiveDriverStatus(item.statut)).length,
    vehicules_disponibles: scopedVehicles.filter((item) => item.statut === 'disponible').length,
    itineraires_en_cours: scopedRoutes.filter((item) => item.statut === 'en_cours').length,
  });
});

deliveryRoutes.get('/livraisons', (req, res) => {
  const list = filterByTenant(state.livraisons, getAuthUser(req)).map((item) =>
    enrichDelivery(item, state.livreurs, state.vehicules, state.itineraires)
  );
  res.json({ livraisons: list, items: list, total: list.length });
});

deliveryRoutes.get('/livraisons/:id', (req, res) => {
  const item = findScopedItem(state.livraisons, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livraison introuvable.' });
  res.json(enrichDelivery(item, state.livreurs, state.vehicules, state.itineraires));
});

deliveryRoutes.post('/livraisons', (req, res) => {
  const user = getAuthUser(req);
  const payload = sanitizeCrudPayload(req.body);
  const statut = normalizeDeliveryStatus(payload.statut || 'en_attente');
  const id = nextId(state.livraisons);
  const now = new Date().toISOString();
  const created: Record<string, any> = {
    ...payload,
    id,
    reference: payload.reference || `LIV-2026-${String(id).padStart(3, '0')}`,
    statut,
    suivis: [{
      id: 1,
      livraison_id: id,
      statut,
      commentaire: 'Livraison créée.',
      localisation_lat: null,
      localisation_lng: null,
      date_mise_a_jour: now,
    }],
    tenant_id: user?.tenant_id ?? 1,
    created_at: now,
  };
  state.livraisons.unshift(created);
  res.status(201).json(enrichDelivery(created, state.livreurs, state.vehicules, state.itineraires));
});

deliveryRoutes.put('/livraisons/:id', (req, res) => {
  const item = findScopedItem(state.livraisons, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livraison introuvable.' });
  const payload = sanitizeCrudPayload(req.body);
  if (payload.statut !== undefined && !ALLOWED_DELIVERY_STATUSES.has(String(payload.statut).toLowerCase())) {
    return res.status(400).json({ message: 'Statut de livraison invalide.' });
  }
  const index = state.livraisons.findIndex((candidate) => candidate.id === item.id);
  const updated = {
    ...item,
    ...payload,
    nom_destinataire: payload.nom_destinataire ?? payload.client_nom ?? item.nom_destinataire,
    client_nom: payload.nom_destinataire ?? payload.client_nom ?? item.client_nom,
    adresse_livraison: payload.adresse_livraison ?? payload.adresse ?? item.adresse_livraison,
    adresse: payload.adresse_livraison ?? payload.adresse ?? item.adresse,
    date_livraison_prevue: payload.date_livraison_prevue ?? payload.date_prevue ?? item.date_livraison_prevue,
    date_prevue: payload.date_livraison_prevue ?? payload.date_prevue ?? item.date_prevue,
    statut: payload.statut ? normalizeDeliveryStatus(payload.statut) : item.statut,
    updated_at: new Date().toISOString(),
  };
  state.livraisons[index] = updated;
  res.json(enrichDelivery(updated, state.livreurs, state.vehicules, state.itineraires));
});

deliveryRoutes.delete('/livraisons/:id', (req, res) => {
  const item = findScopedItem(state.livraisons, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livraison introuvable.' });
  const index = state.livraisons.findIndex((candidate) => candidate.id === item.id);
  const [removed] = state.livraisons.splice(index, 1);
  res.json({ deleted: true, item: removed });
});

deliveryRoutes.get('/livraisons/:id/suivis', (req, res) => {
  const item = findScopedItem(state.livraisons, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livraison introuvable.' });
  const suivis = Array.isArray(item.suivis) ? item.suivis : [];
  res.json({ suivis, items: suivis });
});

deliveryRoutes.post('/livraisons/:id/suivi', (req, res) => {
  const item = findScopedItem(state.livraisons, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livraison introuvable.' });
  const rawStatus = String(req.body?.statut || '').trim().toLowerCase();
  if (!ALLOWED_DELIVERY_STATUSES.has(rawStatus)) {
    return res.status(400).json({ message: 'Statut de suivi invalide.' });
  }
  const statut = normalizeDeliveryStatus(rawStatus);
  const lat = req.body?.localisation_lat !== null && req.body?.localisation_lat !== '' && req.body?.localisation_lat !== undefined
    ? Number(req.body.localisation_lat)
    : null;
  const lng = req.body?.localisation_lng !== null && req.body?.localisation_lng !== '' && req.body?.localisation_lng !== undefined
    ? Number(req.body.localisation_lng)
    : null;
  if ((lat !== null && Number.isNaN(lat)) || (lng !== null && Number.isNaN(lng))) {
    return res.status(400).json({ message: 'Coordonnées GPS invalides.' });
  }
  if (!Array.isArray(item.suivis)) item.suivis = [];
  const entry = {
    id: nextId(item.suivis),
    livraison_id: item.id,
    statut,
    commentaire: String(req.body?.commentaire || '').trim().slice(0, 500),
    localisation_lat: lat,
    localisation_lng: lng,
    date_mise_a_jour: new Date().toISOString(),
  };
  item.suivis.push(entry);
  item.statut = statut;
  item.updated_at = entry.date_mise_a_jour;
  res.status(201).json({
    suivi: entry,
    livraison: enrichDelivery(item, state.livreurs, state.vehicules, state.itineraires),
  });
});

deliveryRoutes.post('/livraisons/:id/avancer', (req, res) => {
  const item = findScopedItem(state.livraisons, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livraison introuvable.' });
  const next = nextDeliveryStatus(item.statut);
  if (!next) return res.status(409).json({ message: 'Cette livraison ne peut plus avancer de statut.' });
  if (!Array.isArray(item.suivis)) item.suivis = [];
  const now = new Date().toISOString();
  const entry = {
    id: nextId(item.suivis),
    livraison_id: item.id,
    statut: next,
    commentaire: `Statut avancé vers « ${next} ».`,
    localisation_lat: null,
    localisation_lng: null,
    date_mise_a_jour: now,
  };
  item.suivis.push(entry);
  item.statut = next;
  item.updated_at = now;
  res.json({
    livraison: enrichDelivery(item, state.livreurs, state.vehicules, state.itineraires),
    suivi: entry,
  });
});

deliveryRoutes.post('/livraisons/:id/statut', (req, res) => {
  const item = findScopedItem(state.livraisons, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livraison introuvable.' });
  const rawStatus = String(req.body?.statut || '').trim().toLowerCase();
  if (!ALLOWED_DELIVERY_STATUSES.has(rawStatus)) {
    return res.status(400).json({ message: 'Statut de livraison invalide.' });
  }
  item.statut = normalizeDeliveryStatus(rawStatus);
  item.updated_at = new Date().toISOString();
  res.json({ livraison: enrichDelivery(item, state.livreurs, state.vehicules, state.itineraires) });
});

deliveryRoutes.post('/livraisons/:id/assigner', (req, res) => {
  const item = findScopedItem(state.livraisons, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livraison introuvable.' });
  if (req.body?.livreur_id !== undefined) item.livreur_id = req.body.livreur_id ? Number(req.body.livreur_id) : null;
  if (req.body?.vehicule_id !== undefined) item.vehicule_id = req.body.vehicule_id ? Number(req.body.vehicule_id) : null;
  if (req.body?.itineraire_id !== undefined) item.itineraire_id = req.body.itineraire_id ? Number(req.body.itineraire_id) : null;
  item.updated_at = new Date().toISOString();
  res.json({ livraison: enrichDelivery(item, state.livreurs, state.vehicules, state.itineraires) });
});
