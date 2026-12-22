import { Router, type Request } from 'express';
import type { UserRecord } from '../seedData';
import { filterByTenant } from '../helpers';
import { mountCrud } from './crud.routes';
import { state } from '../state';

export const businessRoutes = Router();

function getAuthUser(req: Request): UserRecord | undefined {
  return (req as Request & { authUser?: UserRecord }).authUser;
}

mountCrud(businessRoutes, '/employes', 'employes', 'employes', () => ({
  statut: 'actif',
  tenant_id: 1,
}));
mountCrud(businessRoutes, '/presences', 'presences', 'presences', () => ({ tenant_id: 1 }));
mountCrud(businessRoutes, '/conges', 'conges', 'conges', () => ({
  statut: 'en_attente',
  tenant_id: 1,
}));
mountCrud(businessRoutes, '/salaires', 'salaires', 'salaires', () => ({ tenant_id: 1 }));
mountCrud(businessRoutes, '/primes', 'primes', 'primes', () => ({ tenant_id: 1 }));
mountCrud(businessRoutes, '/stagiaires', 'stagiaires', 'stagiaires', () => ({ tenant_id: 1 }));
mountCrud(businessRoutes, '/comptes', 'comptes', 'comptes', () => ({
  solde: 0,
  tenant_id: 1,
}));

businessRoutes.get('/ecritures/journal', (req, res) => {
  // Le journal agrège deux collections : sans scoping, un tenant voyait les
  // écritures, les totaux débit/crédit et le plan comptable des autres.
  const user = getAuthUser(req);
  const scopedComptes = filterByTenant(state.comptes, user);
  const scopedEcritures = filterByTenant(state.ecritures, user);
  let running = 0;
  let totalDebit = 0;
  let totalCredit = 0;
  const comptesMap = new Map<string, { compte_id: number; numero: string; nom: string; debit: number; credit: number; solde: number }>();
  for (const account of scopedComptes) {
    const number = String(account.numero || account.code || account.id);
    comptesMap.set(number, {
      compte_id: Number(account.id),
      numero: number,
      nom: account.nom || account.libelle || `Compte ${number}`,
      debit: 0,
      credit: 0,
      solde: 0,
    });
  }
  const entries = scopedEcritures.map((entry, index) => {
    const debit = Number(entry.montant_debit ?? entry.montant ?? 0);
    const credit = Number(entry.montant_credit ?? entry.montant ?? 0);
    totalDebit += debit;
    totalCredit += credit;
    running += debit - credit;
    const accountNumber = String(entry.compte_numero || entry.compte_debit || '512');
    const account = comptesMap.get(accountNumber);
    if (account) {
      account.debit += debit;
      account.credit += credit;
      account.solde = account.debit - account.credit;
    }
    return {
      ...entry,
      id: entry.id ?? index + 1,
      compte_numero: accountNumber,
      compte_nom: account?.nom || entry.compte_nom || accountNumber,
      montant_debit: debit,
      montant_credit: credit,
      statut: entry.statut || 'validee',
      solde_courant: running,
    };
  });
  res.json({
    total_debit: totalDebit,
    total_credit: totalCredit,
    ecritures: entries,
    comptes_resume: Array.from(comptesMap.values()),
  });
});

businessRoutes.post('/ecritures/:id/valider', (req, res) => {
  // Écriture : la recherche se fait dans le périmètre tenant. Une écriture
  // d'un autre tenant répond 404 (pas de 403 qui confirmerait son existence).
  const scoped = filterByTenant(state.ecritures, getAuthUser(req));
  const item = scoped.find((entry) => String(entry.id) === req.params.id);
  if (!item) return res.status(404).json({ message: 'Écriture introuvable.' });
  item.statut = 'validee';
  res.json({ ecriture: item });
});

mountCrud(businessRoutes, '/ecritures', 'ecritures', 'ecritures', () => ({
  date: new Date().toISOString(),
  tenant_id: 1,
}));

businessRoutes.get('/tresorerie/solde', (req, res) => {
  // Solde = somme des mouvements + base des comptes classe 5 : les deux
  // collections sont scopées, sinon le solde inclut la trésorerie des autres.
  const user = getAuthUser(req);
  const transactions = filterByTenant(state.tresorerie, user);
  let totalEntrees = 0;
  let totalSorties = 0;
  for (const transaction of transactions) {
    const amount = Number(transaction.montant) || 0;
    if (transaction.type_operation === 'sortie') totalSorties += amount;
    else totalEntrees += amount;
  }
  const baseBalance = filterByTenant(state.comptes, user)
    .filter((account) => String(account.classe) === '5')
    .reduce((sum, account) => sum + (Number(account.solde) || 0), 0);
  res.json({
    solde: baseBalance + totalEntrees - totalSorties,
    total_entrees: totalEntrees,
    total_sorties: totalSorties,
  });
});

mountCrud(businessRoutes, '/tresorerie', 'tresorerie', 'tresorerie', () => ({ tenant_id: 1 }));

businessRoutes.get('/resultats', (req, res) => {
  const details = filterByTenant(state.comptes, getAuthUser(req))
    .filter((account) =>
      account.type === 'produit' || account.type === 'charge' ||
      account.type_compte === 'produit' || account.type_compte === 'charge'
    )
    .map((account) => ({
      compte_id: Number(account.id),
      numero: String(account.numero || account.code || account.id),
      nom: account.nom || account.libelle || '',
      type_compte: account.type_compte || account.type,
      montant: Number(account.solde) || 0,
    }));
  const products = details.filter((item) => item.type_compte === 'produit')
    .reduce((sum, item) => sum + item.montant, 0);
  const charges = details.filter((item) => item.type_compte === 'charge')
    .reduce((sum, item) => sum + item.montant, 0);
  const period = new Date().toISOString().slice(0, 7);
  res.json({
    total_produits: products,
    total_charges: charges,
    resultat_net: products - charges,
    par_periode: [{ periode: period, produits: products, charges: charges, resultat: products - charges }],
    details,
  });
});

mountCrud(businessRoutes, '/commandes-achat', 'commandesAchat', 'commandes', () => ({
  statut: 'brouillon',
  tenant_id: 1,
}));
mountCrud(businessRoutes, '/receptions', 'receptions', 'receptions', () => ({ tenant_id: 1 }));
mountCrud(businessRoutes, '/devis', 'devis', 'devis', () => ({
  statut: 'brouillon',
  tenant_id: 1,
}));
mountCrud(businessRoutes, '/bons-livraison', 'bonsLivraison', 'bons_livraison', () => ({ tenant_id: 1 }));
mountCrud(businessRoutes, '/avoirs', 'avoirs', 'avoirs', () => ({ tenant_id: 1 }));
mountCrud(businessRoutes, '/documents', 'documents', 'documents', () => ({ tenant_id: 1 }));
mountCrud(businessRoutes, '/modeles-documents', 'modelesDocuments', 'modeles', () => ({ tenant_id: 1 }));
