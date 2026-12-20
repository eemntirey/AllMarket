// src/pages/ProductDetail.jsx
import React, { useEffect, useMemo, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import { publicCatalogueService } from '../services/api';
import { useCart } from '../contexts/CartContext';
import './ProductDetail.css';

const formatAr = (value) =>
  `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })
    .format(Math.round(Number(value) || 0))
    .replace(/\u202F/g, ' ')}\u00A0Ar`;

const initialsOf = (name) =>
  (name || 'EP')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');

const ProductDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { addItem, totalItems } = useCart();
  const [product, setProduct] = useState(null);
  const [loading, setLoading] = useState(true);
  const [quantity, setQuantity] = useState(1);

  useEffect(() => {
    const fetchProduct = async () => {
      try {
        setLoading(true);
        const response = await publicCatalogueService.getProduit(id);
        const data = response.data?.produit || response.data || null;
        if (!data || !data.id) {
          throw new Error('Not found');
        }
        setProduct(data);
        const stock = Number(data.quantite_stock ?? data.stock ?? 0);
        const moq = Number(data.moq) || 1;
        setQuantity(stock > 0 ? Math.min(moq, stock) : 1);
      } catch (err) {
        console.error('Error fetching product:', err);
        toast.error('Produit introuvable');
        navigate('/');
      } finally {
        setLoading(false);
      }
    };
    fetchProduct();
  }, [id, navigate]);

  const paliers = useMemo(() => {
    if (!Array.isArray(product?.paliers) || product.paliers.length === 0) return [];
    return [...product.paliers].sort((a, b) => Number(a.min) - Number(b.min));
  }, [product]);

  const activeUnitPrice = useMemo(() => {
    if (!product) return 0;
    const base = Number(product.prix_vente_ht || product.prix || 0);
    if (paliers.length === 0) return base;
    const match = paliers.find((p) => {
      const min = Number(p.min) || 0;
      const max = p.max === null || p.max === undefined ? Infinity : Number(p.max);
      return quantity >= min && quantity <= max;
    });
    if (match) return Number(match.prix);
    if (quantity < Number(paliers[0].min)) return Number(paliers[0].prix);
    return Number(paliers[paliers.length - 1].prix);
  }, [product, paliers, quantity]);

  if (loading) {
    return (
      <div className="pd-page">
        <div className="loading-screen" style={{ minHeight: '50vh', background: 'transparent' }}>
          <p>Chargement du produit...</p>
        </div>
      </div>
    );
  }

  if (!product) {
    return (
      <div className="pd-page">
        <div className="pd-card" style={{ display: 'block', textAlign: 'center', padding: '48px 24px' }}>
          <p style={{ marginBottom: 16 }}>Produit introuvable.</p>
          <Link to="/" className="pd-add-btn" style={{ display: 'inline-flex', width: 'auto' }}>
            Retour au catalogue
          </Link>
        </div>
      </div>
    );
  }

  const imageSrc = product.image_url || product.image || product.photo;
  const stock = Number(product.quantite_stock ?? product.stock ?? 0);
  const lowThreshold = Number(product.seuil_alerte ?? 10);
  const moq = Number(product.moq) || 1;
  const unit = product.unite || 'unités';
  const tva = product.tva !== undefined ? Number(product.tva) : null;
  const sellerName = product.fournisseur?.nom || product.tenant_nom;
  const sellerCity = product.fournisseur?.ville;
  const isVerified = Boolean(product.fournisseur?.verified);
  const categoryLabel = product.categorie_nom || product.categorie || 'Catalogue';
  const maxQty = Math.max(1, stock);
  const subtotal = activeUnitPrice * quantity;

  const stockTone = stock <= 0 ? 'out' : stock <= lowThreshold ? 'low' : 'ok';
  const stockLabel =
    stock <= 0
      ? 'Rupture de stock'
      : stock <= lowThreshold
        ? `Stock limité · ${stock} ${unit}`
        : `En stock · ${stock} ${unit}`;

  const clampQty = (val) => Math.max(1, Math.min(maxQty, val));

  const handleAddToCart = () => {
    if (stock <= 0) return;
    addItem(
      { ...product, prix_vente_ht: activeUnitPrice, tenant_nom: product.tenant_nom || sellerName },
      quantity
    );
    toast.success(`${product.nom} ajouté au panier (${quantity})`);
  };

  const specs = [
    { label: 'Catégorie', value: categoryLabel },
    product.reference && { label: 'Référence', value: product.reference },
    product.marque && { label: 'Marque', value: product.marque },
    sellerName && { label: 'Fournisseur', value: sellerName },
    sellerCity && { label: 'Expédition depuis', value: sellerCity },
    moq > 1 && { label: 'Commande minimale', value: `${moq} ${unit}` },
    { label: 'Unité de vente', value: unit },
    tva !== null && { label: 'TVA applicable', value: `${tva} %` },
  ].filter(Boolean);

  return (
    <div className="pd-page">
      <div className="pd-topbar">
        <nav className="pd-breadcrumb" aria-label="Fil d'Ariane">
          <Link to="/">
            <i className="ti ti-arrow-left" aria-hidden="true" />
            Catalogue
          </Link>
          <span className="pd-breadcrumb__sep">/</span>
          <span>{categoryLabel}</span>
          {product.reference && (
            <>
              <span className="pd-breadcrumb__sep">/</span>
              <span className="pd-breadcrumb__current">{product.reference}</span>
            </>
          )}
        </nav>

        <Link to="/cart" className="pd-cart-link">
          <i className="ti ti-shopping-bag" aria-hidden="true" />
          Mon panier
          {totalItems > 0 && <span className="pd-cart-count">{totalItems}</span>}
        </Link>
      </div>

      <div className="pd-card">
        {/* Left column: visual, seller & assurances */}
        <div className="pd-media-col">
          <div className="pd-image-frame">
            {imageSrc ? (
              <img src={imageSrc} alt={product.nom} />
            ) : (
              <div className="pd-image-placeholder">
                <i className="ti ti-photo" aria-hidden="true" />
                <span>Visuel produit</span>
              </div>
            )}
          </div>

          {sellerName && (
            <div className="pd-seller-card">
              <div className="pd-seller-info">
                <div className="pd-seller-avatar" aria-hidden="true">
                  {initialsOf(sellerName)}
                </div>
                <div>
                  <div className="pd-seller-name">
                    <span>{sellerName}</span>
                    {isVerified && (
                      <span className="pd-verified">
                        <i className="ti ti-rosette-discount-check-filled" aria-hidden="true" />
                        Vérifié
                      </span>
                    )}
                  </div>
                  {sellerCity && (
                    <div className="pd-seller-meta">
                      <i className="ti ti-map-pin" aria-hidden="true" /> {sellerCity}
                    </div>
                  )}
                </div>
              </div>

              {product.note && (
                <div className="pd-rating">
                  <i className="ti ti-star-filled" aria-hidden="true" />
                  <strong>{Number(product.note).toFixed(1).replace('.', ',')}</strong>
                  {product.avis ? <span>({product.avis} avis)</span> : null}
                </div>
              )}
            </div>
          )}

          <div className="pd-assurance">
            <div className="pd-assurance-item">
              <i className="ti ti-truck-delivery" aria-hidden="true" />
              <span>Livraison suivie</span>
            </div>
            <div className="pd-assurance-item">
              <i className="ti ti-file-invoice" aria-hidden="true" />
              <span>Facture conforme</span>
            </div>
            <div className="pd-assurance-item">
              <i className="ti ti-shield-check" aria-hidden="true" />
              <span>Paiement sécurisé</span>
            </div>
          </div>
        </div>

        {/* Right column: title, price, tiers, purchase & specs */}
        <div className="pd-info-col">
          <div className="pd-head">
            <div className="pd-eyebrow-row">
              <span className="pd-category">{categoryLabel}</span>
              {product.reference && (
                <span className="pd-ref">RÉF. {product.reference}</span>
              )}
            </div>
            <h1 className="pd-title">{product.nom}</h1>
            {product.description_courte && (
              <p className="pd-short-desc">{product.description_courte}</p>
            )}
          </div>

          <div className="pd-price-block">
            <div>
              <div className="pd-price-line">
                <span className="pd-price">{formatAr(activeUnitPrice)}</span>
                <span className="pd-price-unit">HT / unité</span>
              </div>
              {tva !== null && (
                <p className="pd-price-tax">
                  {tva > 0 ? `TVA ${tva} % en sus (${formatAr(activeUnitPrice * (1 + tva / 100))} TTC)` : 'Exonéré de TVA'}
                </p>
              )}
            </div>
            <span className={`pd-stock pd-stock--${stockTone}`}>{stockLabel}</span>
          </div>

          {paliers.length > 0 && (
            <div className="pd-tiers">
              <span className="pd-section-label">Tarifs dégressifs</span>
              <div className="pd-tiers-grid">
                {paliers.map((p, idx) => {
                  const min = Number(p.min) || 1;
                  const max = p.max === null || p.max === undefined ? null : Number(p.max);
                  const isActive =
                    quantity >= min && (max === null ? true : quantity <= max);
                  const rangeLabel = max ? `${min} – ${max}` : `${min}+`;
                  return (
                    <button
                      type="button"
                      key={idx}
                      className={`pd-tier${isActive ? ' is-active' : ''}`}
                      onClick={() => setQuantity(clampQty(min))}
                      disabled={stock <= 0}
                    >
                      <span className="pd-tier__qty">{rangeLabel} {unit}</span>
                      <span className="pd-tier__price">{formatAr(p.prix)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="pd-actions">
            <div className="pd-stepper" aria-label="Sélecteur de quantité">
              <button
                type="button"
                className="pd-stepper__btn"
                onClick={() => setQuantity((q) => clampQty(q - 1))}
                disabled={stock <= 0 || quantity <= 1}
                aria-label="Diminuer la quantité"
              >
                −
              </button>
              <input
                type="number"
                min="1"
                max={maxQty}
                value={quantity}
                onChange={(e) => setQuantity(clampQty(parseInt(e.target.value, 10) || 1))}
                className="pd-stepper__input"
                aria-label="Quantité"
                disabled={stock <= 0}
              />
              <button
                type="button"
                className="pd-stepper__btn"
                onClick={() => setQuantity((q) => clampQty(q + 1))}
                disabled={stock <= 0 || quantity >= maxQty}
                aria-label="Augmenter la quantité"
              >
                +
              </button>
            </div>

            <button
              type="button"
              className="pd-add-btn"
              onClick={handleAddToCart}
              disabled={stock <= 0}
            >
              <i className="ti ti-shopping-bag-plus" aria-hidden="true" />
              <span>{stock <= 0 ? 'Rupture de stock' : 'Ajouter au panier'}</span>
              {stock > 0 && (
                <>
                  <span className="pd-add-btn__sep">·</span>
                  <span className="pd-add-btn__total">{formatAr(subtotal)}</span>
                </>
              )}
            </button>
          </div>

          {moq > 1 && stock > 0 && (
            <p className="pd-moq-note">
              Quantité minimale recommandée : {moq} {unit}.
            </p>
          )}

          {product.description_longue && (
            <div className="pd-description">
              <span className="pd-section-label">Description</span>
              <p>{product.description_longue}</p>
            </div>
          )}

          <div className="pd-specs">
            <span className="pd-section-label">Fiche technique</span>
            <dl className="pd-specs-list">
              {specs.map((item) => (
                <div className="pd-spec-row" key={item.label}>
                  <dt>{item.label}</dt>
                  <dd>{item.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ProductDetail;
