// src/pages/Checkout.jsx
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, Link } from 'react-router-dom';
import { toast } from 'react-toastify';
import { publicCatalogueService, setPublicTenantContext } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useCart } from '../contexts/CartContext';
import './Pages.css';
import './Checkout.css';

const PAYMENT_METHODS = [
  { value: 'MVOLA', label: 'MVola', icon: 'ti-device-mobile', placeholder: '034 12 345 67' },
  { value: 'ORANGE_MONEY', label: 'Orange Money', icon: 'ti-device-mobile', placeholder: '032 12 345 67' },
  { value: 'AIRTEL_MONEY', label: 'Airtel Money', icon: 'ti-device-mobile', placeholder: '033 12 345 67' },
  { value: 'BRED', label: 'Carte bancaire', icon: 'ti-credit-card', placeholder: '' },
];

const PAYMENT_LABEL = {
  livraison: 'Paiement à la livraison',
  mvola: 'MVola',
  orange_money: 'Orange Money',
  airtel_money: 'Airtel Money',
  bred: 'Carte bancaire',
  MVOLA: 'MVola',
  ORANGE_MONEY: 'Orange Money',
  AIRTEL_MONEY: 'Airtel Money',
  BRED: 'Carte bancaire',
};

const formatAr = (value) =>
  `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })
    .format(Math.round(Number(value) || 0))
    .replace(/\u202F/g, ' ')}\u00A0Ar`;

const resolveTierPrice = (product, quantity) => {
  const base = Number(product?.prix_vente_ht || product?.prix || 0);
  const paliers = Array.isArray(product?.paliers) ? product.paliers : [];
  if (paliers.length === 0) return base;
  const sorted = [...paliers].sort((a, b) => Number(a.min) - Number(b.min));
  const match = sorted.find((p) => {
    const min = Number(p.min) || 0;
    const max = p.max === null || p.max === undefined ? Infinity : Number(p.max);
    return quantity >= min && quantity <= max;
  });
  if (match) return Number(match.prix);
  if (quantity < Number(sorted[0].min)) return Number(sorted[0].prix);
  return Number(sorted[sorted.length - 1].prix);
};

const Checkout = () => {
  const location = useLocation();
  const { user } = useAuth();
  const { cart: ctxCart, clearCart } = useCart();
  const cart = ctxCart.length ? ctxCart : (location.state?.cart || []);

  const [loading, setLoading] = useState(cart.length > 0);
  const [submitting, setSubmitting] = useState(false);
  const [confirmingPay, setConfirmingPay] = useState(false);
  const [checkingPay, setCheckingPay] = useState(false);
  const idempotencyKeyRef = useRef(null);

  const [orderResult, setOrderResult] = useState(null);
  const [paymentInfo, setPaymentInfo] = useState(null);
  const [products, setProducts] = useState([]);
  const [tenantInfo, setTenantInfo] = useState(null);

  const [paymentMode, setPaymentMode] = useState('delivery');
  const [paymentMethod, setPaymentMethod] = useState('MVOLA');
  const [paymentPhone, setPaymentPhone] = useState(user?.telephone || '');
  const [paymentError, setPaymentError] = useState('');

  const [formData, setFormData] = useState({
    nom: user?.nom || '',
    prenom: user?.prenom || '',
    email: user?.email || '',
    telephone: user?.telephone || '',
    adresse: '',
    ville: '',
    code_postal: '',
    pays: 'Madagascar',
  });

  useEffect(() => {
    const fetchProducts = async () => {
      if (cart.length === 0) {
        setLoading(false);
        return;
      }
      try {
        const responses = await Promise.all(
          cart.map((item) => publicCatalogueService.getProduit(item.id || item.produit_id))
        );
        const prods = responses.map((r) => r.data?.produit || r.data);
        setProducts(prods);
        const first = prods[0];
        if (first?.tenant_id) {
          try {
            const { data } = await publicCatalogueService.getTenant(first.tenant_id);
            setTenantInfo(data);
            if (data?.slug) {
              setPublicTenantContext({ slug: data.slug, domaine: data.domaine });
            }
          } catch (_) {
            // best-effort
          }
        }
      } catch (err) {
        toast.error('Erreur chargement produits');
      } finally {
        setLoading(false);
      }
    };
    fetchProducts();
  }, [cart]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (name === 'telephone' && !paymentPhone) {
      setPaymentPhone(value);
    }
  };

  const handleModeChange = (mode) => {
    setPaymentMode(mode);
    setPaymentError('');
    if (mode === 'online' && !paymentPhone && formData.telephone) {
      setPaymentPhone(formData.telephone);
    }
  };

  const selectedOperator = useMemo(
    () => PAYMENT_METHODS.find((m) => m.value === paymentMethod) || PAYMENT_METHODS[0],
    [paymentMethod]
  );

  const lineItems = useMemo(() => {
    return products.map((product, idx) => {
      const productId = product.id || product.produit_id;
      const cartItem =
        cart.find((item) => String(item.id || item.produit_id) === String(productId)) || cart[idx];
      const qty = Math.max(1, Number(cartItem?.quantite) || 1);
      const unitPrice = resolveTierPrice(product, qty);
      return { product, qty, unitPrice, total: unitPrice * qty };
    });
  }, [products, cart]);

  const orderTotal = useMemo(
    () => lineItems.reduce((sum, item) => sum + item.total, 0),
    [lineItems]
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setPaymentError('');

    const email = (formData.email || '').trim();
    const tel = (formData.telephone || '').trim();
    if (!formData.nom.trim() || !email || !tel || !formData.adresse.trim() || !formData.ville.trim()) {
      toast.error('Veuillez renseigner nom, email, téléphone, adresse et ville.');
      return;
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      toast.error('Adresse email invalide.');
      return;
    }
    if (cart.length === 0) {
      toast.error('Votre panier est vide.');
      return;
    }

    const effectivePayPhone = (paymentPhone || tel).trim();
    if (paymentMode === 'online' && paymentMethod !== 'BRED') {
      if (effectivePayPhone.replace(/\D/g, '').length < 8) {
        setPaymentError('Indiquez un numéro mobile money valide (au moins 8 chiffres).');
        return;
      }
    }

    try {
      setSubmitting(true);
      const items = cart.map((item) => ({
        produit_id: item.id || item.produit_id,
        quantite: item.quantite || 1,
      }));
      const modePaiementValue =
        paymentMode === 'online' ? paymentMethod.toLowerCase() : 'livraison';

      const payload = {
        client: {
          nom: formData.nom.trim(),
          prenom: formData.prenom.trim(),
          email,
          telephone: tel,
          adresse: formData.adresse.trim(),
          ville: formData.ville.trim(),
          code_postal: formData.code_postal.trim(),
          pays: formData.pays,
        },
        items,
        mode_paiement: modePaiementValue,
        paiement_mode: paymentMode,
        paiement_operateur: paymentMode === 'online' ? paymentMethod : null,
        paiement_telephone: paymentMode === 'online' && paymentMethod !== 'BRED' ? effectivePayPhone : null,
      };

      if (!idempotencyKeyRef.current) {
        idempotencyKeyRef.current = `order:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
      }
      const response = await publicCatalogueService.createCommande(payload, {
        idempotencyKey: idempotencyKeyRef.current,
      });
      idempotencyKeyRef.current = null;

      const resData = response.data;
      const commande = resData?.commande || resData;
      const ref = commande?.reference || resData?.reference || resData?.ref;
      const createdOrder = {
        reference: ref,
        total: Number(commande?.montant_total ?? orderTotal),
        client_nom: commande?.client_nom || `${formData.prenom} ${formData.nom}`.trim(),
        mode_paiement: commande?.mode_paiement || modePaiementValue,
        paiement_mode: paymentMode,
        paiement_operateur: paymentMode === 'online' ? paymentMethod : null,
        paiement_telephone: paymentMode === 'online' && paymentMethod !== 'BRED' ? effectivePayPhone : null,
        paiement_statut: commande?.paiement_statut || (paymentMode === 'online' ? 'en_attente' : 'a_la_livraison'),
      };

      setOrderResult(createdOrder);

      if (paymentMode === 'online' && ref) {
        try {
          const { data: pay } = await publicCatalogueService.createCommandePapiPayment(ref, {
            payment_method: paymentMethod,
            telephone: effectivePayPhone,
            client: {
              nom: formData.nom.trim(),
              prenom: formData.prenom.trim(),
              email,
              telephone: effectivePayPhone,
            },
          });
          setPaymentInfo(pay);
          toast.success(`Commande créée — paiement ${selectedOperator.label} prêt à être confirmé.`);
        } catch (payErr) {
          const msg =
            payErr?.response?.data?.message ||
            'Le paiement en ligne a échoué, vous pouvez régler à la livraison.';
          setPaymentInfo({ status: 'fallback', message: msg });
          toast.warning(msg);
        }
      } else {
        toast.success('Commande confirmée (paiement à la livraison).');
      }

      clearCart();
    } catch (err) {
      console.error('Error creating order:', err);
      const msg = err.response?.data?.message || 'Échec de la création de la commande';
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmOnlinePayment = async () => {
    if (!orderResult?.reference || confirmingPay) return;
    try {
      setConfirmingPay(true);
      const { data } = await publicCatalogueService.confirmCommandePapiPayment(
        orderResult.reference,
        { payment_method: orderResult.paiement_operateur || paymentMethod }
      );
      setPaymentInfo((prev) => ({ ...(prev || {}), ...data, status: 'paid' }));
      setOrderResult((prev) => ({ ...prev, paiement_statut: 'paye' }));
      toast.success('Paiement confirmé avec succès.');
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Impossible de confirmer le paiement.');
    } finally {
      setConfirmingPay(false);
    }
  };

  const handleCheckPaymentStatus = async () => {
    if (!orderResult?.reference || checkingPay) return;
    try {
      setCheckingPay(true);
      const { data } = await publicCatalogueService.getCommandePapiStatus(orderResult.reference);
      setPaymentInfo((prev) => ({ ...(prev || {}), ...data }));
      if (data?.status === 'paid') {
        setOrderResult((prev) => ({ ...prev, paiement_statut: 'paye' }));
        toast.success('Paiement confirmé.');
      } else {
        toast.info('Paiement toujours en attente de validation.');
      }
    } catch (err) {
      toast.error('Impossible de vérifier le statut du paiement.');
    } finally {
      setCheckingPay(false);
    }
  };

  const orderRef = orderResult?.reference;
  const qrData = orderRef ? `${window.location.origin}/order-tracking/${orderRef}` : '';
  const qrUrl = qrData
    ? `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${encodeURIComponent(qrData)}`
    : '';
  const isPaid = orderResult?.paiement_statut === 'paye' || paymentInfo?.status === 'paid';
  const isOnlinePending = orderResult?.paiement_mode === 'online' && !isPaid && paymentInfo?.status !== 'fallback';

  if (loading) {
    return (
      <div className="page-container">
        <div className="loading-screen">
          <div className="spinner-large"></div>
          <p>Chargement...</p>
        </div>
      </div>
    );
  }

  if (cart.length === 0 && !orderRef) {
    return (
      <div className="page-container">
        <div className="alert error">
          <p>Panier vide</p>
          <Link to="/" className="btn-primary">Retour à l'accueil</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="page-container">
      <div className="public-card" style={{ marginBottom: '18px' }}>
        <div className="public-card__header">
          <div>
            <div className="public-card__title">Commander</div>
            <div className="public-card__subtitle">
              {tenantInfo ? `chez ${tenantInfo.nom}` : 'Finalisez votre commande'}
            </div>
          </div>
        </div>
      </div>

      {!orderRef ? (
        <div className="checkout-layout">
          <div className="public-card">
            <div className="public-card__header">
              <div className="public-card__title">Produits sélectionnés</div>
            </div>
            <hr className="public-divider" />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {lineItems.map(({ product, qty, total }, idx) => (
                <div
                  key={product.id || idx}
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}
                >
                  <div>
                    <p style={{ fontWeight: 700, fontSize: '15px' }}>{product.nom}</p>
                    <p className="public-card__subtitle">Quantité : {qty}</p>
                  </div>
                  <p style={{ fontFamily: 'var(--font-heading)', fontWeight: 800, fontSize: '17px', fontVariantNumeric: 'tabular-nums' }}>
                    {formatAr(total)}
                  </p>
                </div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px', borderTop: '1px solid var(--color-border)', paddingTop: '12px' }}>
                <p style={{ fontWeight: 700, fontSize: '15px' }}>Total</p>
                <p style={{ fontFamily: 'var(--font-heading)', fontWeight: 800, fontSize: '20px', fontVariantNumeric: 'tabular-nums' }}>
                  {formatAr(orderTotal)}
                </p>
              </div>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="co-form">
            <div className="co-form__head">
              <h2 className="co-form__title">Vos coordonnées</h2>
            </div>
            <hr className="co-divider" />

            <div className="co-fields">
              <div className="co-field">
                <label htmlFor="nom">Nom</label>
                <input id="nom" name="nom" value={formData.nom} onChange={handleChange} required />
              </div>
              <div className="co-field">
                <label htmlFor="prenom">Prénom</label>
                <input id="prenom" name="prenom" value={formData.prenom} onChange={handleChange} required />
              </div>
              <div className="co-field">
                <label htmlFor="email">Email</label>
                <input id="email" name="email" type="email" value={formData.email} onChange={handleChange} required />
              </div>
              <div className="co-field">
                <label htmlFor="telephone">Téléphone</label>
                <input
                  id="telephone"
                  name="telephone"
                  type="tel"
                  placeholder="034 12 345 67"
                  value={formData.telephone}
                  onChange={handleChange}
                  required
                />
              </div>
              <div className="co-field co-field--full">
                <label htmlFor="adresse">Adresse de livraison</label>
                <input id="adresse" name="adresse" value={formData.adresse} onChange={handleChange} required />
              </div>
              <div className="co-fields-3">
                <div className="co-field">
                  <label htmlFor="ville">Ville</label>
                  <input id="ville" name="ville" value={formData.ville} onChange={handleChange} required />
                </div>
                <div className="co-field">
                  <label htmlFor="code_postal">Code postal</label>
                  <input id="code_postal" name="code_postal" value={formData.code_postal} onChange={handleChange} />
                </div>
                <div className="co-field">
                  <label htmlFor="pays">Pays</label>
                  <select id="pays" name="pays" value={formData.pays} onChange={handleChange}>
                    <option value="Madagascar">Madagascar</option>
                    <option value="Comores">Comores</option>
                    <option value="Maurice">Maurice</option>
                    <option value="Seychelles">Seychelles</option>
                    <option value="Tanzanie">Tanzanie</option>
                    <option value="Kenya">Kenya</option>
                  </select>
                </div>
              </div>
            </div>

            <hr className="co-divider" />
            <h2 className="co-form__title">Mode de paiement</h2>

            <div className="co-modes" role="radiogroup" aria-label="Mode de paiement">
              <label className={`co-mode${paymentMode === 'delivery' ? ' is-active' : ''}`}>
                <input
                  type="radio"
                  name="paymentMode"
                  value="delivery"
                  checked={paymentMode === 'delivery'}
                  onChange={() => handleModeChange('delivery')}
                />
                <span>
                  <span className="co-mode__label">Paiement à la livraison</span>
                  <span className="co-mode__desc">
                    Réglez directement le vendeur à la réception des produits.
                  </span>
                </span>
              </label>

              <label className={`co-mode${paymentMode === 'online' ? ' is-active' : ''}`}>
                <input
                  type="radio"
                  name="paymentMode"
                  value="online"
                  checked={paymentMode === 'online'}
                  onChange={() => handleModeChange('online')}
                />
                <span>
                  <span className="co-mode__label">Paiement en ligne (Papi)</span>
                  <span className="co-mode__desc">
                    MVola, Orange Money, Airtel Money ou carte bancaire.
                  </span>
                </span>
              </label>
            </div>

            {paymentMode === 'online' && (
              <div className="co-online-panel">
                <div className="co-operators" role="group" aria-label="Opérateur de paiement">
                  {PAYMENT_METHODS.map((m) => (
                    <button
                      type="button"
                      key={m.value}
                      className={`co-operator${paymentMethod === m.value ? ' is-active' : ''}`}
                      onClick={() => {
                        setPaymentMethod(m.value);
                        setPaymentError('');
                      }}
                    >
                      <i className={`ti ${m.icon}`} aria-hidden="true" />
                      <span>{m.label}</span>
                    </button>
                  ))}
                </div>

                {paymentMethod !== 'BRED' ? (
                  <div className="co-field">
                    <label htmlFor="payment_phone">
                      Numéro {selectedOperator.label}
                    </label>
                    <input
                      id="payment_phone"
                      type="tel"
                      placeholder={selectedOperator.placeholder}
                      value={paymentPhone}
                      onChange={(e) => {
                        setPaymentPhone(e.target.value);
                        setPaymentError('');
                      }}
                    />
                    <p className="co-field__hint">
                      Une référence de paiement {selectedOperator.label} sera générée à la validation de votre commande.
                    </p>
                  </div>
                ) : (
                  <p className="co-field__hint">
                    Une référence sécurisée de règlement par carte bancaire sera créée après validation.
                  </p>
                )}

                {paymentError && (
                  <p className="co-field__error" role="alert">
                    {paymentError}
                  </p>
                )}
              </div>
            )}

            <button type="submit" className="co-submit" disabled={submitting}>
              {submitting ? (
                'Traitement...'
              ) : (
                <>
                  <span>
                    {paymentMode === 'online'
                      ? `Commander via ${selectedOperator.label}`
                      : 'Confirmer la commande'}
                  </span>
                  <span style={{ opacity: 0.45 }}>·</span>
                  <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                    {formatAr(orderTotal)}
                  </span>
                </>
              )}
            </button>
          </form>
        </div>
      ) : (
        <div className="co-confirm">
          <span
            className={`co-confirm__badge ${isOnlinePending ? 'co-confirm__badge--pending' : 'co-confirm__badge--ok'}`}
          >
            <i
              className={`ti ${isOnlinePending ? 'ti-clock' : 'ti-circle-check-filled'}`}
              aria-hidden="true"
            />
            {isPaid
              ? 'Paiement confirmé'
              : isOnlinePending
                ? 'Paiement en attente'
                : 'Commande confirmée'}
          </span>

          <h2 style={{ margin: '0 0 6px', fontFamily: 'var(--font-heading)', fontSize: '22px' }}>
            {isPaid ? 'Merci, votre paiement est validé' : 'Commande enregistrée'}
          </h2>
          <p style={{ margin: 0, color: '#6b7280', fontSize: '14px' }}>
            {paymentInfo?.message ||
              (orderResult.paiement_mode === 'delivery'
                ? 'Vous paierez le montant total à la réception de votre commande.'
                : 'Finalisez votre paiement ci-dessous pour confirmer l’expédition.')}
          </p>

          <dl className="co-confirm__meta">
            <div>
              <dt>Référence commande</dt>
              <dd>{orderRef}</dd>
            </div>
            <div>
              <dt>Montant</dt>
              <dd>{formatAr(orderResult.total)}</dd>
            </div>
            <div>
              <dt>Mode de paiement</dt>
              <dd>{PAYMENT_LABEL[orderResult.paiement_operateur || orderResult.mode_paiement] || orderResult.mode_paiement}</dd>
            </div>
            <div>
              <dt>Statut du paiement</dt>
              <dd>
                {isPaid
                  ? 'Payé'
                  : orderResult.paiement_mode === 'delivery'
                    ? 'À régler à la livraison'
                    : 'En attente de confirmation'}
              </dd>
            </div>
            {paymentInfo?.payment_ref && (
              <div>
                <dt>Référence paiement</dt>
                <dd>{paymentInfo.payment_ref}</dd>
              </div>
            )}
            {orderResult.paiement_telephone && (
              <div>
                <dt>Numéro débité</dt>
                <dd>{orderResult.paiement_telephone}</dd>
              </div>
            )}
          </dl>

          {qrUrl && <img src={qrUrl} alt="QR Code" style={{ margin: '12px auto', display: 'block', borderRadius: 8 }} />}

          <div className="co-confirm__actions">
            {isOnlinePending && (
              <>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={handleConfirmOnlinePayment}
                  disabled={confirmingPay}
                >
                  {confirmingPay ? 'Validation...' : 'Confirmer le paiement (démo)'}
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleCheckPaymentStatus}
                  disabled={checkingPay}
                >
                  {checkingPay ? 'Vérification...' : 'Vérifier le statut'}
                </button>
              </>
            )}
            <Link to={`/order-tracking/${orderRef}`} className={isOnlinePending ? 'btn-secondary' : 'btn-primary'}>
              Suivre ma commande
            </Link>
          </div>
        </div>
      )}
    </div>
  );
};

export default Checkout;