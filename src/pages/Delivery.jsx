import { useState, useEffect, useCallback } from 'react';
import { toast } from 'react-toastify';
import { livreurService, vehiculeService, itineraireService, livraisonService } from '../services/api';
import './Pages.css';
import './Delivery.css';

const TABS = [
  { id: 'livraisons', label: 'Livraisons', icon: 'ti-truck-delivery' },
  { id: 'livreurs', label: 'Livreurs', icon: 'ti-steering-wheel' },
  { id: 'vehicules', label: 'Véhicules', icon: 'ti-car' },
  { id: 'itineraires', label: 'Itinéraires', icon: 'ti-route' },
  { id: 'suivis', label: 'Suivis', icon: 'ti-map-pin' },
];

const STATUS_TONES = {
  en_attente: 'warning',
  chargee: 'info',
  en_route: 'info',
  en_cours: 'info',
  livree: 'success',
  retournee: 'neutral',
  echec: 'danger',
  actif: 'success',
  disponible: 'success',
  en_mission: 'info',
  inactif: 'neutral',
  en_conges: 'warning',
  en_maintenance: 'warning',
  planifie: 'warning',
  termine: 'success',
  annule: 'danger',
};

const STATUS_LABELS = {
  en_attente: 'En attente',
  chargee: 'Chargée',
  en_route: 'En route',
  en_cours: 'En cours',
  livree: 'Livrée',
  retournee: 'Retournée',
  echec: 'Échec',
  actif: 'Actif',
  disponible: 'Disponible',
  en_mission: 'En mission',
  inactif: 'Inactif',
  en_conges: 'En congés',
  en_maintenance: 'En maintenance',
  planifie: 'Planifié',
  termine: 'Terminé',
  annule: 'Annulé',
};

const EMPTY_LIVREUR = { nom: '', prenom: '', telephone: '', email: '', numero_permis: '', statut: 'actif' };
const EMPTY_VEHICULE = { marque: '', modele: '', plaque_immatriculation: '', type: 'camion', capacite_charge: '', capacite_volume: '', statut: 'disponible' };
const EMPTY_ITINERAIRE = { nom: '', description: '', date_depart: '', date_retour: '', points_intermediaires: '', livreur_id: '', vehicule_id: '', statut: 'planifie' };
const EMPTY_LIVRAISON = { vente_id: '', commande_client_id: '', itineraire_id: '', livreur_id: '', vehicule_id: '', adresse_livraison: '', ville_livraison: '', telephone_livraison: '', nom_destinataire: '', date_livraison_prevue: '', statut: 'en_attente', notes: '' };
const EMPTY_SUIVI = { statut: '', commentaire: '', localisation_lat: '', localisation_lng: '' };

const ACTIVE_DELIVERY_STATUSES = new Set(['en_attente', 'chargee', 'en_route', 'en_cours']);
const ACTIVE_DRIVER_STATUSES = new Set(['actif', 'disponible', 'en_cours', 'en_mission']);

const driverDisplayName = (l) => l?.nom_complet || `${l?.prenom || ''} ${l?.nom || ''}`.trim() || `Livreur #${l?.id}`;
const vehiclePlate = (v) => v?.plaque_immatriculation || v?.immatriculation || '';
const formatDateShort = (val) => (val ? String(val).slice(0, 16).replace('T', ' ') : '—');
const normalizeValue = (val) => (val === 0 ? '0' : (val ?? ''));

const StatusBadge = ({ status }) => (
  <span className={`badge ${STATUS_TONES[status] || 'neutral'}`}>
    {STATUS_LABELS[status] || status || '—'}
  </span>
);

export default function Delivery() {
  const [tab, setTab] = useState('livraisons');
  const [livreurs, setLivreurs] = useState([]);
  const [vehicules, setVehicules] = useState([]);
  const [itineraires, setItineraires] = useState([]);
  const [livraisons, setLivraisons] = useState([]);
  const [suivis, setSuivis] = useState({});
  const [loading, setLoading] = useState(true);

  const [livreurForm, setLivreurForm] = useState(EMPTY_LIVREUR);
  const [vehiculeForm, setVehiculeForm] = useState(EMPTY_VEHICULE);
  const [itineraireForm, setItineraireForm] = useState(EMPTY_ITINERAIRE);
  const [livraisonForm, setLivraisonForm] = useState(EMPTY_LIVRAISON);
  const [suiviForms, setSuiviForms] = useState({});

  const [editingId, setEditingId] = useState(null);
  const [editingType, setEditingType] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [associerId, setAssocierId] = useState(null);
  const [associerUserId, setAssocierUserId] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(null);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [lRes, vRes, iRes, liRes] = await Promise.allSettled([
        livreurService.getAll(),
        vehiculeService.getAll(),
        itineraireService.getAll(),
        livraisonService.getAll(),
      ]);
      setLivreurs(lRes.status === 'fulfilled' ? (lRes.value?.data?.livreurs || lRes.value?.data || []) : []);
      setVehicules(vRes.status === 'fulfilled' ? (vRes.value?.data?.vehicules || vRes.value?.data || []) : []);
      setItineraires(iRes.status === 'fulfilled' ? (iRes.value?.data?.itineraires || iRes.value?.data || []) : []);
      setLivraisons(liRes.status === 'fulfilled' ? (liRes.value?.data?.livraisons || liRes.value?.data || []) : []);

      const failed = [lRes, vRes, iRes, liRes].filter((r) => r.status === 'rejected');
      if (failed.length > 0) {
        const msg = failed[0].reason?.response?.data?.message || failed[0].reason?.message || 'Erreur lors du chargement';
        toast.error(msg);
      }
    } catch {
      toast.error('Erreur lors du chargement des livraisons');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  if (loading && livreurs.length === 0 && vehicules.length === 0 && itineraires.length === 0 && livraisons.length === 0) {
    return (
      <div className="page-container">
        <div className="loading-screen">
          <div className="spinner-large"></div>
          <p>Chargement des livraisons...</p>
        </div>
      </div>
    );
  }

  const getService = (type) => {
    if (type === 'livreur') return livreurService;
    if (type === 'vehicule') return vehiculeService;
    if (type === 'itineraire') return itineraireService;
    return livraisonService;
  };

  const resetForm = (type) => {
    setEditingId(null);
    setEditingType(null);
    if (type === 'livreur') setLivreurForm(EMPTY_LIVREUR);
    else if (type === 'vehicule') setVehiculeForm(EMPTY_VEHICULE);
    else if (type === 'itineraire') setItineraireForm(EMPTY_ITINERAIRE);
    else if (type === 'livraison') setLivraisonForm(EMPTY_LIVRAISON);
  };

  const handleSubmit = async (e, type) => {
    e.preventDefault();
    if (type === 'itineraire' && itineraireForm.date_depart && itineraireForm.date_retour) {
      if (Date.parse(itineraireForm.date_retour) < Date.parse(itineraireForm.date_depart)) {
        toast.error('La date de retour doit être postérieure à la date de départ.');
        return;
      }
    }
    setSubmitting(true);
    try {
      let data;
      if (type === 'livreur') {
        data = { ...livreurForm };
      } else if (type === 'vehicule') {
        const charge = vehiculeForm.capacite_charge !== '' ? Number(vehiculeForm.capacite_charge) : null;
        const volume = vehiculeForm.capacite_volume !== '' ? Number(vehiculeForm.capacite_volume) : null;
        data = {
          ...vehiculeForm,
          immatriculation: vehiculeForm.plaque_immatriculation,
          capacite_charge: charge,
          capacite_kg: charge,
          capacite_volume: volume,
        };
      } else if (type === 'itineraire') {
        const steps = itineraireForm.points_intermediaires
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);
        data = {
          ...itineraireForm,
          livreur_id: itineraireForm.livreur_id ? Number(itineraireForm.livreur_id) : null,
          vehicule_id: itineraireForm.vehicule_id ? Number(itineraireForm.vehicule_id) : null,
          points_intermediaires: steps.length > 0 ? JSON.stringify(steps) : null,
        };
      } else {
        data = {
          ...livraisonForm,
          livreur_id: livraisonForm.livreur_id ? Number(livraisonForm.livreur_id) : null,
          vehicule_id: livraisonForm.vehicule_id ? Number(livraisonForm.vehicule_id) : null,
          itineraire_id: livraisonForm.itineraire_id ? Number(livraisonForm.itineraire_id) : null,
          vente_id: livraisonForm.vente_id ? Number(livraisonForm.vente_id) : null,
          commande_client_id: livraisonForm.commande_client_id ? Number(livraisonForm.commande_client_id) : null,
        };
      }

      const svc = getService(type);
      if (editingType === type && editingId) {
        await svc.update(editingId, data);
        toast.success('Modifié avec succès');
      } else {
        await svc.create(data);
        toast.success('Créé avec succès');
      }
      resetForm(type);
      await fetchAll();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Erreur lors de l’enregistrement');
    } finally {
      setSubmitting(false);
    }
  };

  const executeDelete = async (type, id) => {
    setSubmitting(true);
    try {
      await getService(type).delete(id);
      toast.success('Supprimé');
      setConfirmDelete(null);
      if (editingType === type && editingId === id) {
        resetForm(type);
      }
      await fetchAll();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Erreur de suppression');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAssocier = async (id) => {
    if (!associerUserId || Number(associerUserId) <= 0) {
      toast.error('Veuillez saisir un ID utilisateur valide.');
      return;
    }
    setSubmitting(true);
    try {
      await livreurService.associerUtilisateur(id, Number(associerUserId));
      toast.success('Compte associé');
      setAssocierId(null);
      setAssocierUserId('');
      await fetchAll();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Impossible d’associer ce compte');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEdit = (item, type) => {
    setConfirmDelete(null);
    setEditingId(item.id);
    setEditingType(type);
    if (type === 'livreur') {
      setLivreurForm({
        nom: item.nom || '',
        prenom: item.prenom || '',
        telephone: item.telephone || '',
        email: item.email || '',
        numero_permis: item.numero_permis || '',
        statut: item.statut || 'actif',
      });
    } else if (type === 'vehicule') {
      setVehiculeForm({
        marque: item.marque || '',
        modele: item.modele || '',
        plaque_immatriculation: vehiclePlate(item),
        type: item.type || 'camion',
        capacite_charge: normalizeValue(item.capacite_charge ?? item.capacite_kg),
        capacite_volume: normalizeValue(item.capacite_volume),
        statut: item.statut || 'disponible',
      });
    } else if (type === 'itineraire') {
      setItineraireForm({
        nom: item.nom || '',
        description: item.description || '',
        date_depart: item.date_depart ? String(item.date_depart).slice(0, 16) : '',
        date_retour: item.date_retour ? String(item.date_retour).slice(0, 16) : '',
        points_intermediaires: (() => {
          try {
            const arr = JSON.parse(item.points_intermediaires || '[]');
            return Array.isArray(arr) ? arr.join('\n') : (item.points_intermediaires || '');
          } catch {
            return item.points_intermediaires || '';
          }
        })(),
        livreur_id: item.livreur_id || '',
        vehicule_id: item.vehicule_id || '',
        statut: item.statut || 'planifie',
      });
    } else if (type === 'livraison') {
      setLivraisonForm({
        vente_id: normalizeValue(item.vente_id),
        commande_client_id: normalizeValue(item.commande_client_id),
        itineraire_id: item.itineraire_id || '',
        livreur_id: item.livreur_id || '',
        vehicule_id: item.vehicule_id || '',
        adresse_livraison: item.adresse_livraison || item.adresse || '',
        ville_livraison: item.ville_livraison || '',
        telephone_livraison: item.telephone_livraison || '',
        nom_destinataire: item.nom_destinataire || item.client_nom || '',
        date_livraison_prevue: (item.date_livraison_prevue || item.date_prevue) ? String(item.date_livraison_prevue || item.date_prevue).slice(0, 16) : '',
        statut: item.statut || 'en_attente',
        notes: item.notes || '',
      });
    }
    setTab(type === 'livraison' ? 'livraisons' : `${type}s`);
  };

  const viewSuivis = async (livraisonId) => {
    try {
      const res = await livraisonService.getSuivis(livraisonId);
      setSuivis((prev) => ({ ...prev, [livraisonId]: res.data?.suivis || [] }));
    } catch (err) {
      toast.error(err.response?.data?.message || 'Erreur lors du chargement des suivis');
    }
    setTab('suivis');
  };

  const getSuiviForm = (livraisonId) => suiviForms[livraisonId] || EMPTY_SUIVI;
  const updateSuiviForm = (livraisonId, patch) => {
    setSuiviForms((prev) => ({
      ...prev,
      [livraisonId]: { ...(prev[livraisonId] || EMPTY_SUIVI), ...patch },
    }));
  };

  const submitSuivi = async (e, livraisonId) => {
    e.preventDefault();
    if (!livraisonId) return;
    const form = getSuiviForm(livraisonId);
    if (!form.statut) {
      toast.error('Veuillez choisir un statut.');
      return;
    }
    setSubmitting(true);
    try {
      await livraisonService.addSuivi(livraisonId, {
        ...form,
        localisation_lat: form.localisation_lat !== '' ? Number(form.localisation_lat) : null,
        localisation_lng: form.localisation_lng !== '' ? Number(form.localisation_lng) : null,
      });
      toast.success('Suivi ajouté');
      setSuiviForms((prev) => ({ ...prev, [livraisonId]: EMPTY_SUIVI }));
      const res = await livraisonService.getSuivis(livraisonId);
      setSuivis((prev) => ({ ...prev, [livraisonId]: res.data?.suivis || [] }));
      await fetchAll();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Erreur lors de l’ajout du suivi');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAvancer = async (id) => {
    try {
      await livraisonService.avancer(id);
      toast.success('Statut avancé');
      if (suivis[id]) {
        const res = await livraisonService.getSuivis(id);
        setSuivis((prev) => ({ ...prev, [id]: res.data?.suivis || [] }));
      }
      await fetchAll();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Impossible d’avancer le statut');
    }
  };

  const renderDeleteControl = (type, id) => {
    const isPending = confirmDelete?.type === type && confirmDelete?.id === id;
    if (isPending) {
      return (
        <span className="delivery-confirm">
          <button
            type="button"
            className="btn-small btn-danger"
            disabled={submitting}
            onClick={() => executeDelete(type, id)}
          >
            Confirmer
          </button>
          <button
            type="button"
            className="btn-small btn-secondary"
            disabled={submitting}
            onClick={() => setConfirmDelete(null)}
          >
            Non
          </button>
        </span>
      );
    }
    return (
      <button
        type="button"
        className="btn-small btn-delete"
        title="Supprimer"
        onClick={() => setConfirmDelete({ type, id })}
      >
        <i className="ti ti-trash" />
      </button>
    );
  };

  const counts = {
    livraisons: livraisons.length,
    livreurs: livreurs.length,
    vehicules: vehicules.length,
    itineraires: itineraires.length,
    suivis: Object.values(suivis).reduce((sum, list) => sum + list.length, 0),
  };

  const livraisonsActives = livraisons.filter((l) => ACTIVE_DELIVERY_STATUSES.has(l.statut)).length;
  const livreursActifs = livreurs.filter((l) => ACTIVE_DRIVER_STATUSES.has(l.statut)).length;
  const vehiculesDispo = vehicules.filter((v) => v.statut === 'disponible').length;
  const itinerairesEnCours = itineraires.filter((i) => i.statut === 'en_cours').length;

  return (
    <div className="page-container delivery-page">
      <div className="page-header">
        <h1>Gestion des livraisons</h1>
        <p>Planifiez et suivez vos tournées, livreurs, véhicules et itinéraires.</p>
      </div>

      <div className="delivery-stats">
        <div className="delivery-stat">
          <span className="delivery-stat__icon"><i className="ti ti-truck-delivery" /></span>
          <div className="delivery-stat__body">
            <span className="delivery-stat__value">{livraisonsActives}</span>
            <span className="delivery-stat__label">Livraisons actives</span>
          </div>
        </div>
        <div className="delivery-stat">
          <span className="delivery-stat__icon"><i className="ti ti-steering-wheel" /></span>
          <div className="delivery-stat__body">
            <span className="delivery-stat__value">{livreursActifs}</span>
            <span className="delivery-stat__label">Livreurs actifs</span>
          </div>
        </div>
        <div className="delivery-stat">
          <span className="delivery-stat__icon"><i className="ti ti-car" /></span>
          <div className="delivery-stat__body">
            <span className="delivery-stat__value">{vehiculesDispo}</span>
            <span className="delivery-stat__label">Véhicules dispo.</span>
          </div>
        </div>
        <div className="delivery-stat">
          <span className="delivery-stat__icon"><i className="ti ti-route" /></span>
          <div className="delivery-stat__body">
            <span className="delivery-stat__value">{itinerairesEnCours}</span>
            <span className="delivery-stat__label">Itinéraires en cours</span>
          </div>
        </div>
      </div>

      <div className="delivery-tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`delivery-tab ${tab === t.id ? 'is-active' : ''}`}
            onClick={() => {
              setTab(t.id);
              setEditingId(null);
              setEditingType(null);
              setConfirmDelete(null);
            }}
          >
            <i className={`ti ${t.icon}`} />
            <span>{t.label}</span>
            <span className="delivery-tab__count">{counts[t.id] || 0}</span>
          </button>
        ))}
      </div>

      {tab === 'livreurs' && (
        <div className="card">
          <div className="delivery-section-head">
            <h3>{editingType === 'livreur' ? 'Modifier le livreur' : 'Nouveau livreur'}</h3>
          </div>
          <form onSubmit={(e) => handleSubmit(e, 'livreur')} className="form-grid">
            <div className="form-group">
              <label>Prénom *</label>
              <input value={livreurForm.prenom} onChange={(e) => setLivreurForm({ ...livreurForm, prenom: e.target.value })} required />
            </div>
            <div className="form-group">
              <label>Nom *</label>
              <input value={livreurForm.nom} onChange={(e) => setLivreurForm({ ...livreurForm, nom: e.target.value })} required />
            </div>
            <div className="form-group">
              <label>Téléphone</label>
              <input value={livreurForm.telephone} onChange={(e) => setLivreurForm({ ...livreurForm, telephone: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Email</label>
              <input type="email" value={livreurForm.email} onChange={(e) => setLivreurForm({ ...livreurForm, email: e.target.value })} />
            </div>
            <div className="form-group">
              <label>N° permis</label>
              <input value={livreurForm.numero_permis} onChange={(e) => setLivreurForm({ ...livreurForm, numero_permis: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Statut</label>
              <select value={livreurForm.statut} onChange={(e) => setLivreurForm({ ...livreurForm, statut: e.target.value })}>
                <option value="actif">Actif</option>
                <option value="disponible">Disponible</option>
                <option value="en_mission">En mission</option>
                <option value="en_conges">En congés</option>
                <option value="inactif">Inactif</option>
              </select>
            </div>
            <div className="form-group delivery-form-actions">
              <button type="submit" className="btn-primary" disabled={submitting}>
                {submitting ? <span className="btn-spinner" /> : (editingType === 'livreur' ? 'Modifier' : 'Créer')}
              </button>
              {editingType === 'livreur' && (
                <button type="button" className="btn-secondary" onClick={() => resetForm('livreur')} disabled={submitting}>
                  Annuler
                </button>
              )}
            </div>
          </form>
          <div className="table-container">
            <table className="data-table delivery-table">
              <thead>
                <tr>
                  <th>Nom</th>
                  <th>Prénom</th>
                  <th>Téléphone</th>
                  <th>Email</th>
                  <th>Statut</th>
                  <th>Compte associé</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {livreurs.map((l) => (
                  <tr key={l.id}>
                    <td>{l.nom || '—'}</td>
                    <td>{l.prenom || '—'}</td>
                    <td>{l.telephone || '—'}</td>
                    <td>{l.email || '—'}</td>
                    <td><StatusBadge status={l.statut} /></td>
                    <td>{l.utilisateur_id ? `Utilisateur #${l.utilisateur_id}` : '—'}</td>
                    <td>
                      <span className="delivery-actions">
                        <button type="button" className="btn-small btn-edit" title="Modifier" onClick={() => handleEdit(l, 'livreur')}>
                          <i className="ti ti-edit" />
                        </button>
                        {associerId === l.id ? (
                          <>
                            <input
                              type="number"
                              min="1"
                              placeholder="ID util."
                              value={associerUserId}
                              onChange={(e) => setAssocierUserId(e.target.value)}
                              className="delivery-assoc-input"
                            />
                            <button type="button" className="btn-small btn-primary" disabled={submitting} onClick={() => handleAssocier(l.id)}>
                              <i className="ti ti-check" />
                            </button>
                            <button type="button" className="btn-small btn-secondary" disabled={submitting} onClick={() => { setAssocierId(null); setAssocierUserId(''); }}>
                              <i className="ti ti-x" />
                            </button>
                          </>
                        ) : (
                          <button type="button" className="btn-small btn-edit" title="Associer compte" onClick={() => { setAssocierId(l.id); setAssocierUserId(''); }}>
                            <i className="ti ti-user-plus" />
                          </button>
                        )}
                        {renderDeleteControl('livreur', l.id)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {livreurs.length === 0 && <div className="delivery-empty"><i className="ti ti-user-off" /><span>Aucun livreur enregistré.</span></div>}
        </div>
      )}

      {tab === 'vehicules' && (
        <div className="card">
          <div className="delivery-section-head">
            <h3>{editingType === 'vehicule' ? 'Modifier le véhicule' : 'Nouveau véhicule'}</h3>
          </div>
          <form onSubmit={(e) => handleSubmit(e, 'vehicule')} className="form-grid">
            <div className="form-group">
              <label>Marque *</label>
              <input value={vehiculeForm.marque} onChange={(e) => setVehiculeForm({ ...vehiculeForm, marque: e.target.value })} required />
            </div>
            <div className="form-group">
              <label>Modèle *</label>
              <input value={vehiculeForm.modele} onChange={(e) => setVehiculeForm({ ...vehiculeForm, modele: e.target.value })} required />
            </div>
            <div className="form-group">
              <label>Plaque *</label>
              <input value={vehiculeForm.plaque_immatriculation} onChange={(e) => setVehiculeForm({ ...vehiculeForm, plaque_immatriculation: e.target.value })} required />
            </div>
            <div className="form-group">
              <label>Type</label>
              <select value={vehiculeForm.type} onChange={(e) => setVehiculeForm({ ...vehiculeForm, type: e.target.value })}>
                <option value="camion">Camion</option>
                <option value="van">Van</option>
                <option value="voiture">Voiture</option>
                <option value="moto">Moto</option>
              </select>
            </div>
            <div className="form-group">
              <label>Capacité charge (kg)</label>
              <input type="number" min="0" value={vehiculeForm.capacite_charge} onChange={(e) => setVehiculeForm({ ...vehiculeForm, capacite_charge: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Capacité volume (L)</label>
              <input type="number" min="0" value={vehiculeForm.capacite_volume} onChange={(e) => setVehiculeForm({ ...vehiculeForm, capacite_volume: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Statut</label>
              <select value={vehiculeForm.statut} onChange={(e) => setVehiculeForm({ ...vehiculeForm, statut: e.target.value })}>
                <option value="disponible">Disponible</option>
                <option value="en_mission">En mission</option>
                <option value="en_maintenance">En maintenance</option>
              </select>
            </div>
            <div className="form-group delivery-form-actions">
              <button type="submit" className="btn-primary" disabled={submitting}>
                {submitting ? <span className="btn-spinner" /> : (editingType === 'vehicule' ? 'Modifier' : 'Créer')}
              </button>
              {editingType === 'vehicule' && (
                <button type="button" className="btn-secondary" onClick={() => resetForm('vehicule')} disabled={submitting}>
                  Annuler
                </button>
              )}
            </div>
          </form>
          <div className="table-container">
            <table className="data-table delivery-table">
              <thead>
                <tr>
                  <th>Marque</th>
                  <th>Modèle</th>
                  <th>Plaque</th>
                  <th>Type</th>
                  <th>Charge / Volume</th>
                  <th>Statut</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {vehicules.map((v) => {
                  const charge = v.capacite_charge ?? v.capacite_kg;
                  const vol = v.capacite_volume;
                  return (
                    <tr key={v.id}>
                      <td>{v.marque || '—'}</td>
                      <td>{v.modele || '—'}</td>
                      <td>{vehiclePlate(v) || '—'}</td>
                      <td>{v.type || '—'}</td>
                      <td>{charge != null || vol != null ? `${charge ?? '—'} kg / ${vol ?? '—'} L` : '—'}</td>
                      <td><StatusBadge status={v.statut} /></td>
                      <td>
                        <span className="delivery-actions">
                          <button type="button" className="btn-small btn-edit" title="Modifier" onClick={() => handleEdit(v, 'vehicule')}>
                            <i className="ti ti-edit" />
                          </button>
                          {renderDeleteControl('vehicule', v.id)}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {vehicules.length === 0 && <div className="delivery-empty"><i className="ti ti-car-off" /><span>Aucun véhicule enregistré.</span></div>}
        </div>
      )}

      {tab === 'itineraires' && (
        <div className="card">
          <div className="delivery-section-head">
            <h3>{editingType === 'itineraire' ? 'Modifier l’itinéraire' : 'Nouvel itinéraire'}</h3>
          </div>
          <form onSubmit={(e) => handleSubmit(e, 'itineraire')} className="form-grid">
            <div className="form-group">
              <label>Nom *</label>
              <input value={itineraireForm.nom} onChange={(e) => setItineraireForm({ ...itineraireForm, nom: e.target.value })} required />
            </div>
            <div className="form-group full-width">
              <label>Description</label>
              <textarea value={itineraireForm.description} onChange={(e) => setItineraireForm({ ...itineraireForm, description: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Date de départ *</label>
              <input type="datetime-local" value={itineraireForm.date_depart} onChange={(e) => setItineraireForm({ ...itineraireForm, date_depart: e.target.value })} required />
            </div>
            <div className="form-group">
              <label>Date de retour *</label>
              <input type="datetime-local" value={itineraireForm.date_retour} onChange={(e) => setItineraireForm({ ...itineraireForm, date_retour: e.target.value })} required />
            </div>
            <div className="form-group full-width">
              <label>Points intermédiaires (un par ligne)</label>
              <textarea value={itineraireForm.points_intermediaires} onChange={(e) => setItineraireForm({ ...itineraireForm, points_intermediaires: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Livreur *</label>
              <select value={itineraireForm.livreur_id} onChange={(e) => setItineraireForm({ ...itineraireForm, livreur_id: e.target.value })} required>
                <option value="">Choisir un livreur</option>
                {livreurs.map((l) => (
                  <option key={l.id} value={l.id}>{driverDisplayName(l)}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label>Véhicule *</label>
              <select value={itineraireForm.vehicule_id} onChange={(e) => setItineraireForm({ ...itineraireForm, vehicule_id: e.target.value })} required>
                <option value="">Choisir un véhicule</option>
                {vehicules.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.marque} {v.modele}{vehiclePlate(v) ? ` · ${vehiclePlate(v)}` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label>Statut</label>
              <select value={itineraireForm.statut} onChange={(e) => setItineraireForm({ ...itineraireForm, statut: e.target.value })}>
                <option value="planifie">Planifié</option>
                <option value="en_cours">En cours</option>
                <option value="termine">Terminé</option>
                <option value="annule">Annulé</option>
              </select>
            </div>
            <div className="form-group delivery-form-actions">
              <button type="submit" className="btn-primary" disabled={submitting}>
                {submitting ? <span className="btn-spinner" /> : (editingType === 'itineraire' ? 'Modifier' : 'Créer')}
              </button>
              {editingType === 'itineraire' && (
                <button type="button" className="btn-secondary" onClick={() => resetForm('itineraire')} disabled={submitting}>
                  Annuler
                </button>
              )}
            </div>
          </form>
          <div className="table-container">
            <table className="data-table delivery-table">
              <thead>
                <tr>
                  <th>Nom</th>
                  <th>Départ</th>
                  <th>Retour</th>
                  <th>Livreur</th>
                  <th>Véhicule</th>
                  <th>Statut</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {itineraires.map((it) => (
                  <tr key={it.id}>
                    <td>{it.nom || '—'}</td>
                    <td>{formatDateShort(it.date_depart)}</td>
                    <td>{formatDateShort(it.date_retour)}</td>
                    <td>{it.livreur_nom || '—'}</td>
                    <td>{it.vehicule_plaque || '—'}</td>
                    <td><StatusBadge status={it.statut} /></td>
                    <td>
                      <span className="delivery-actions">
                        <button type="button" className="btn-small btn-edit" title="Modifier" onClick={() => handleEdit(it, 'itineraire')}>
                          <i className="ti ti-edit" />
                        </button>
                        {renderDeleteControl('itineraire', it.id)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {itineraires.length === 0 && <div className="delivery-empty"><i className="ti ti-route-off" /><span>Aucun itinéraire planifié.</span></div>}
        </div>
      )}

      {tab === 'livraisons' && (
        <div className="card">
          <div className="delivery-section-head">
            <h3>{editingType === 'livraison' ? 'Modifier la livraison' : 'Nouvelle livraison'}</h3>
          </div>
          <form onSubmit={(e) => handleSubmit(e, 'livraison')} className="form-grid">
            <div className="form-group">
              <label>Vente ID</label>
              <input type="number" min="1" value={livraisonForm.vente_id} onChange={(e) => setLivraisonForm({ ...livraisonForm, vente_id: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Commande client ID</label>
              <input type="number" min="1" value={livraisonForm.commande_client_id} onChange={(e) => setLivraisonForm({ ...livraisonForm, commande_client_id: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Itinéraire</label>
              <select value={livraisonForm.itineraire_id} onChange={(e) => setLivraisonForm({ ...livraisonForm, itineraire_id: e.target.value })}>
                <option value="">Choisir un itinéraire</option>
                {itineraires.map((it) => <option key={it.id} value={it.id}>{it.nom}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label>Livreur</label>
              <select value={livraisonForm.livreur_id} onChange={(e) => setLivraisonForm({ ...livraisonForm, livreur_id: e.target.value })}>
                <option value="">Choisir un livreur</option>
                {livreurs.map((l) => <option key={l.id} value={l.id}>{driverDisplayName(l)}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label>Véhicule</label>
              <select value={livraisonForm.vehicule_id} onChange={(e) => setLivraisonForm({ ...livraisonForm, vehicule_id: e.target.value })}>
                <option value="">Choisir un véhicule</option>
                {vehicules.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.marque} {v.modele}{vehiclePlate(v) ? ` · ${vehiclePlate(v)}` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label>Destinataire *</label>
              <input value={livraisonForm.nom_destinataire} onChange={(e) => setLivraisonForm({ ...livraisonForm, nom_destinataire: e.target.value })} required />
            </div>
            <div className="form-group">
              <label>Adresse</label>
              <input value={livraisonForm.adresse_livraison} onChange={(e) => setLivraisonForm({ ...livraisonForm, adresse_livraison: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Ville</label>
              <input value={livraisonForm.ville_livraison} onChange={(e) => setLivraisonForm({ ...livraisonForm, ville_livraison: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Téléphone</label>
              <input value={livraisonForm.telephone_livraison} onChange={(e) => setLivraisonForm({ ...livraisonForm, telephone_livraison: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Date prévue</label>
              <input type="datetime-local" value={livraisonForm.date_livraison_prevue} onChange={(e) => setLivraisonForm({ ...livraisonForm, date_livraison_prevue: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Statut</label>
              <select value={livraisonForm.statut} onChange={(e) => setLivraisonForm({ ...livraisonForm, statut: e.target.value })}>
                <option value="en_attente">En attente</option>
                <option value="chargee">Chargée</option>
                <option value="en_route">En route</option>
                <option value="livree">Livrée</option>
                <option value="retournee">Retournée</option>
                <option value="echec">Échec</option>
              </select>
            </div>
            <div className="form-group full-width">
              <label>Notes</label>
              <textarea value={livraisonForm.notes} onChange={(e) => setLivraisonForm({ ...livraisonForm, notes: e.target.value })} />
            </div>
            <div className="form-group delivery-form-actions">
              <button type="submit" className="btn-primary" disabled={submitting}>
                {submitting ? <span className="btn-spinner" /> : (editingType === 'livraison' ? 'Modifier' : 'Créer')}
              </button>
              {editingType === 'livraison' && (
                <button type="button" className="btn-secondary" onClick={() => resetForm('livraison')} disabled={submitting}>
                  Annuler
                </button>
              )}
            </div>
          </form>
          <div className="table-container">
            <table className="data-table delivery-table">
              <thead>
                <tr>
                  <th>Destinataire</th>
                  <th>Adresse</th>
                  <th>Livreur</th>
                  <th>Statut</th>
                  <th>Date prévue</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {livraisons.map((l) => (
                  <tr key={l.id}>
                    <td>{l.nom_destinataire || l.client_nom || '—'}</td>
                    <td>{l.adresse_livraison || l.adresse || '—'}</td>
                    <td>{l.livreur_nom || '—'}</td>
                    <td><StatusBadge status={l.statut} /></td>
                    <td>{formatDateShort(l.date_livraison_prevue || l.date_prevue)}</td>
                    <td>
                      <span className="delivery-actions">
                        <button type="button" className="btn-small btn-edit" title="Modifier" onClick={() => handleEdit(l, 'livraison')}>
                          <i className="ti ti-edit" />
                        </button>
                        <button type="button" className="btn-small btn-view" title="Suivis" onClick={() => viewSuivis(l.id)}>
                          <i className="ti ti-map-pin" />
                        </button>
                        {ACTIVE_DELIVERY_STATUSES.has(l.statut) && (
                          <button type="button" className="btn-small btn-primary" title="Avancer statut" onClick={() => handleAvancer(l.id)}>
                            <i className="ti ti-arrow-forward" />
                          </button>
                        )}
                        {renderDeleteControl('livraison', l.id)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {livraisons.length === 0 && <div className="delivery-empty"><i className="ti ti-package-export" /><span>Aucune livraison enregistrée.</span></div>}
        </div>
      )}

      {tab === 'suivis' && (
        <div className="card">
          <div className="delivery-section-head">
            <h3>Suivis de livraison</h3>
          </div>
          {Object.keys(suivis).length === 0 && (
            <div className="delivery-empty">
              <i className="ti ti-map-pin-off" />
              <span>Aucun suivi sélectionné. Cliquez sur « Suivis » sur une livraison pour ouvrir sa chronologie.</span>
            </div>
          )}
          <div className="delivery-track-list">
            {Object.keys(suivis).map((livraisonId) => {
              const livraison = livraisons.find((l) => String(l.id) === String(livraisonId));
              const events = suivis[livraisonId] || [];
              const form = getSuiviForm(livraisonId);
              return (
                <div className="delivery-track" key={livraisonId}>
                  <div className="delivery-track__head">
                    <div>
                      <p className="delivery-track__title">Livraison #{livraisonId}</p>
                      <p className="delivery-track__sub">{livraison ? (livraison.nom_destinataire || livraison.client_nom || '—') : '—'}</p>
                    </div>
                    {livraison && <StatusBadge status={livraison.statut} />}
                  </div>
                  <div className="delivery-track__body">
                    {events.length === 0 ? (
                      <p className="text-muted">Aucun événement de suivi pour l’instant.</p>
                    ) : (
                      <div className="delivery-timeline">
                        {events.map((s) => (
                          <div className="delivery-event" key={s.id}>
                            <span className={`delivery-event__dot tone-${STATUS_TONES[s.statut] || 'neutral'}`} />
                            <p className="delivery-event__status">{STATUS_LABELS[s.statut] || s.statut}</p>
                            <p className="delivery-event__meta">{formatDateShort(s.date_mise_a_jour)}</p>
                            {s.commentaire && <p className="delivery-event__comment">{s.commentaire}</p>}
                            {(s.localisation_lat != null || s.localisation_lng != null) && (
                              <p className="delivery-event__loc">
                                <i className="ti ti-map-pin" />
                                {s.localisation_lat ?? '—'}, {s.localisation_lng ?? '—'}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <form className="delivery-track__add" onSubmit={(e) => submitSuivi(e, Number(livraisonId))}>
                    <div className="form-grid">
                      <div className="form-group">
                        <label>Statut</label>
                        <select value={form.statut} onChange={(e) => updateSuiviForm(livraisonId, { statut: e.target.value })} required>
                          <option value="">Choisir...</option>
                          <option value="en_attente">En attente</option>
                          <option value="chargee">Chargée</option>
                          <option value="en_route">En route</option>
                          <option value="livree">Livrée</option>
                          <option value="retournee">Retournée</option>
                          <option value="echec">Échec</option>
                        </select>
                      </div>
                      <div className="form-group">
                        <label>Latitude</label>
                        <input
                          type="number"
                          step="any"
                          value={form.localisation_lat}
                          onChange={(e) => updateSuiviForm(livraisonId, { localisation_lat: e.target.value })}
                        />
                      </div>
                      <div className="form-group">
                        <label>Longitude</label>
                        <input
                          type="number"
                          step="any"
                          value={form.localisation_lng}
                          onChange={(e) => updateSuiviForm(livraisonId, { localisation_lng: e.target.value })}
                        />
                      </div>
                      <div className="form-group full-width">
                        <label>Commentaire</label>
                        <input
                          value={form.commentaire}
                          onChange={(e) => updateSuiviForm(livraisonId, { commentaire: e.target.value })}
                        />
                      </div>
                      <div className="form-group">
                        <button type="submit" className="btn-small btn-primary" disabled={submitting}>
                          {submitting ? <span className="btn-spinner" /> : <><i className="ti ti-plus" /> Ajouter</>}
                        </button>
                      </div>
                    </div>
                  </form>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
