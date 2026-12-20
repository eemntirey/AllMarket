import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'react-toastify';
import { publicCatalogueService } from '../services/api';
import { useCart } from '../contexts/CartContext';
import {
  CATEGORIES,
  MOCK_PRODUCTS,
  PROMO_BANNERS,
  formatAr,
  normalizeMarketplaceProduct,
} from '../data/marketplaceMock';
import './MarketplaceHome.css';

const categoryIdFor = (value) => {
  const normalized = String(value || '').trim().toLocaleLowerCase('fr');
  if (!normalized) return '';
  return CATEGORIES.find((item) => {
    const label = item.label.toLocaleLowerCase('fr');
    return item.id === normalized || label.includes(normalized) || normalized.includes(label);
  })?.id || normalized;
};

const shortCategoryLabel = (label = '') => label.split('&')[0].trim();

const MarketplaceHome = () => {
  const { addItem, totalItems } = useCart();
  const [products, setProducts] = useState(MOCK_PRODUCTS);
  const [query, setQuery] = useState('');
  const [searchType, setSearchType] = useState('products');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState('featured');
  const [promotionIndex, setPromotionIndex] = useState(0);
  const [rfqOpen, setRfqOpen] = useState(false);
  const [rfqSubmitting, setRfqSubmitting] = useState(false);
  const [rfq, setRfq] = useState({ product: '', quantity: '', budget: '', city: '' });

  useEffect(() => {
    let active = true;
    publicCatalogueService.getProduits().then((response) => {
      if (!active) return;
      const data = response.data?.produits || response.data || [];
      setProducts(Array.isArray(data) && data.length ? data.map(normalizeMarketplaceProduct) : MOCK_PRODUCTS);
    }).catch((error) => {
      console.error('Error fetching marketplace products:', error);
      if (active) setProducts(MOCK_PRODUCTS);
    });
    return () => { active = false; };
  }, []);

  const visibleProducts = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase('fr');
    const filtered = products.filter((product) => {
      const matchesCategory = !category || categoryIdFor(product.categorie_nom || product.categorie) === category;
      const haystack = searchType === 'suppliers'
        ? `${product.fournisseur?.nom || ''} ${product.fournisseur?.ville || ''}`
        : `${product.nom || ''} ${product.categorie_nom || product.categorie || ''} ${product.description_courte || ''}`;
      return matchesCategory && (!normalizedQuery || haystack.toLocaleLowerCase('fr').includes(normalizedQuery));
    });

    const lowestPrice = (product) => Math.min(...(product.paliers || []).map((tier) => Number(tier.prix) || 0));
    if (sort === 'price-asc') return [...filtered].sort((a, b) => lowestPrice(a) - lowestPrice(b));
    if (sort === 'price-desc') return [...filtered].sort((a, b) => lowestPrice(b) - lowestPrice(a));
    if (sort === 'moq') return [...filtered].sort((a, b) => Number(a.moq) - Number(b.moq));
    return filtered;
  }, [products, query, searchType, category, sort]);

  const activePromotion = PROMO_BANNERS[promotionIndex];

  const submitRfq = async (event) => {
    event.preventDefault();
    if (rfqSubmitting) return;
    setRfqSubmitting(true);
    try {
      const response = await publicCatalogueService.createRfq({
        product: rfq.product.trim(),
        quantity: rfq.quantity.trim(),
        budget: rfq.budget.trim(),
        city: rfq.city.trim(),
      });
      const reference = response.data?.reference || response.data?.rfq?.reference;
      toast.success(
        reference
          ? `Demande envoyée (${reference}). Réponse des fournisseurs sous 4 h.`
          : 'Demande de devis envoyée.'
      );
      setRfqOpen(false);
      setRfq({ product: '', quantity: '', budget: '', city: '' });
    } catch (error) {
      toast.error(error.response?.data?.error || 'Impossible d’envoyer la demande.');
    } finally {
      setRfqSubmitting(false);
    }
  };

  const addToCart = (product) => {
    const tiers = product.paliers || [];
    const applicableTier = [...tiers].reverse().find((tier) => Number(tier.min) <= Number(product.moq)) || tiers[0];
    addItem({
      ...product,
      prix_vente_ht: Number(applicableTier?.prix || product.prix_unitaire || 0),
      tenant_nom: product.fournisseur?.nom || product.tenant_nom,
      quantite_stock: product.quantite_stock ?? 999999,
    }, Number(product.moq) || 1);
    toast.success(`${product.nom} ajouté au panier`);
  };

  return (
    <div className="mk">
      <header className="mk-header">
        <div className="mk-container mk-header__inner">
          <Link to="/" className="mk-brand" aria-label="ERP Pro, accueil">
            <span className="mk-brand__mark" aria-hidden="true">EP</span>
            <span className="mk-brand__name">ERP Pro</span>
          </Link>

          <nav className="mk-nav" aria-label="Navigation principale">
            <a href="#market-products">Catalogue</a>
            <button type="button" onClick={() => setRfqOpen(true)}>Devis</button>
            <Link to="/register/company">Entreprises</Link>
            <Link to="/cart" className="mk-nav__cart">
              Panier{totalItems > 0 ? ` (${totalItems})` : ''}
            </Link>
          </nav>

          <div className="mk-header__cta">
            <Link to="/login" className="mk-link-login">Connexion</Link>
            <Link to="/register" className="mk-btn-primary">S’inscrire</Link>
          </div>
        </div>
      </header>

      <main>
        <section className="mk-hero">
          <div className="mk-container mk-hero__inner">
            <div className="mk-hero__copy">
              <h1>Approvisionnement pro, en direct des grossistes.</h1>
              <p>Comparez les tarifs de gros à Madagascar, commandez en ligne ou demandez un devis en deux minutes.</p>

              <form
                className="mk-search"
                onSubmit={(event) => {
                  event.preventDefault();
                  document.getElementById('market-products')?.scrollIntoView({ behavior: 'smooth' });
                }}
              >
                <label className="sr-only" htmlFor="market-search-type">Rechercher parmi</label>
                <select id="market-search-type" value={searchType} onChange={(event) => setSearchType(event.target.value)}>
                  <option value="products">Produits</option>
                  <option value="suppliers">Fournisseurs</option>
                </select>
                <label className="sr-only" htmlFor="market-search-input">Recherche</label>
                <input
                  id="market-search-input"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={searchType === 'suppliers' ? 'Nom ou ville du fournisseur...' : 'Ex. panneau solaire, ciment, riz...'}
                />
                <button type="submit">Rechercher</button>
              </form>
            </div>

            <div className="mk-hero__media">
              <div
                className="mk-spotlight"
                style={{
                  backgroundImage: activePromotion.image
                    ? `linear-gradient(to top, rgba(18, 20, 23, 0.88) 0%, rgba(18, 20, 23, 0.35) 55%, rgba(18, 20, 23, 0.12) 100%), url(${activePromotion.image})`
                    : `linear-gradient(125deg, ${activePromotion.from}, ${activePromotion.to})`,
                }}
              >
                <div className="mk-spotlight__content">
                  <span className="mk-spotlight__meta">{activePromotion.eyebrow}</span>
                  <h2>{activePromotion.title}</h2>
                  <p>{activePromotion.subtitle}</p>
                  <div className="mk-spotlight__bar">
                    <button
                      type="button"
                      className="mk-spotlight__btn"
                      onClick={() => {
                        setCategory(activePromotion.category || '');
                        document.getElementById('market-products')?.scrollIntoView({ behavior: 'smooth' });
                      }}
                    >
                      {activePromotion.cta}
                    </button>
                    <div className="mk-spotlight__dots" aria-label="Choisir une offre">
                      {PROMO_BANNERS.map((item, index) => (
                        <button
                          type="button"
                          key={item.id}
                          className={index === promotionIndex ? 'is-active' : ''}
                          onClick={() => setPromotionIndex(index)}
                          aria-label={`Offre ${index + 1}`}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="mk-catalogue mk-container" id="market-products">
          <div className="mk-catalogue__head">
            <div>
              <h2>Catalogue de gros</h2>
              <p className="mk-catalogue__meta">
                {visibleProducts.length} offre{visibleProducts.length > 1 ? 's' : ''} · Paiement Mvola, Orange Money, PAPI · Livraison nationale
              </p>
            </div>
            <label className="mk-sort">
              <span>Trier</span>
              <select value={sort} onChange={(event) => setSort(event.target.value)}>
                <option value="featured">Recommandés</option>
                <option value="moq">MOQ croissant</option>
                <option value="price-asc">Prix croissant</option>
                <option value="price-desc">Prix décroissant</option>
              </select>
            </label>
          </div>

          <div className="mk-tabs" role="tablist" aria-label="Filtrer par catégorie">
            <button
              type="button"
              role="tab"
              aria-selected={!category}
              className={!category ? 'is-active' : ''}
              onClick={() => setCategory('')}
            >
              Tout
            </button>
            {CATEGORIES.map((item) => (
              <button
                type="button"
                role="tab"
                key={item.id}
                aria-selected={category === item.id}
                className={category === item.id ? 'is-active' : ''}
                onClick={() => setCategory(category === item.id ? '' : item.id)}
              >
                {shortCategoryLabel(item.label)}
              </button>
            ))}
          </div>

          {visibleProducts.length ? (
            <div className="mk-grid">
              {visibleProducts.map((product) => {
                const name = product.nom || product.name || 'Produit professionnel';
                const tiers = product.paliers || [];
                const categoryLabel = CATEGORIES.find((item) => item.id === categoryIdFor(product.categorie_nom || product.categorie))?.label || product.categorie_nom || product.categorie;
                const city = product.fournisseur?.ville || 'Madagascar';
                const supplier = product.fournisseur?.nom || 'Fournisseur';
                return (
                  <article className="mk-card" key={product.id}>
                    <div className="mk-card__media">
                      {product.image_url ? (
                        <img src={product.image_url} alt={name} loading="lazy" referrerPolicy="no-referrer" />
                      ) : (
                        <span className="mk-card__fallback" aria-hidden="true">
                          <i className="ti ti-package" />
                        </span>
                      )}
                    </div>
                    <div className="mk-card__body">
                      <p className="mk-card__meta">
                        {shortCategoryLabel(categoryLabel)} · {city}
                      </p>
                      <h3 className="mk-card__title">{name}</h3>
                      <p className="mk-card__price">
                        {formatAr(tiers[0]?.prix)} <span>/ {product.unite || 'unité'}</span>
                      </p>
                      <p className="mk-card__sub">
                        Min. {Number(product.moq) || 1} · {supplier}
                      </p>
                      <div className="mk-card__actions">
                        <button type="button" className="mk-card__btn" onClick={() => addToCart(product)}>
                          Commander
                        </button>
                        <Link to="/contact" className="mk-card__link">Contacter</Link>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="mk-empty">
              <h3>Aucun produit trouvé</h3>
              <p>Modifiez votre recherche ou réinitialisez les filtres.</p>
              <button type="button" className="mk-btn-secondary" onClick={() => { setCategory(''); setQuery(''); }}>
                Réinitialiser
              </button>
            </div>
          )}
        </section>

        <section className="mk-split mk-container">
          <div className="mk-split__card mk-split__card--dark">
            <h2>Besoin d’un devis sur mesure ?</h2>
            <p>Indiquez le produit, la quantité et la ville. Les grossistes vous répondent sous 4 heures.</p>
            <button type="button" className="mk-btn-accent" onClick={() => setRfqOpen(true)}>
              Demander un devis
            </button>
          </div>
          <div className="mk-split__card">
            <h2>Vous vendez en gros ?</h2>
            <p>Publiez votre catalogue et gérez stocks, ventes et factures depuis ERP Pro.</p>
            <Link to="/register/company" className="mk-btn-dark">
              Ouvrir un compte entreprise
            </Link>
          </div>
        </section>
      </main>

      <footer className="mk-footer">
        <div className="mk-container mk-footer__inner">
          <span className="mk-footer__brand">ERP Pro · Antananarivo, Madagascar</span>
          <nav className="mk-footer__links" aria-label="Liens utiles">
            <Link to="/catalogue">Catalogue</Link>
            <Link to="/documentation">Documentation</Link>
            <Link to="/contact">Contact</Link>
            <Link to="/login">Connexion</Link>
          </nav>
          <span className="mk-footer__copy">© {new Date().getFullYear()} MIHAJA</span>
        </div>
      </footer>

      {rfqOpen && (
        <div
          className="mk-backdrop"
          role="presentation"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setRfqOpen(false); }}
        >
          <section className="mk-modal" role="dialog" aria-modal="true" aria-labelledby="market-rfq-title">
            <button type="button" className="mk-modal__close" aria-label="Fermer" onClick={() => setRfqOpen(false)}>
              <i className="ti ti-x" aria-hidden="true" />
            </button>
            <h2 id="market-rfq-title">Demande de devis</h2>
            <p>Décrivez votre besoin pour recevoir des offres de grossistes vérifiés.</p>
            <form onSubmit={submitRfq}>
              <label>
                Produit recherché
                <input
                  required
                  value={rfq.product}
                  onChange={(event) => setRfq({ ...rfq, product: event.target.value })}
                  placeholder="Ex. panneaux solaires 550 W"
                />
              </label>
              <div className="mk-modal__row">
                <label>
                  Quantité
                  <input
                    required
                    type="number"
                    min="1"
                    value={rfq.quantity}
                    onChange={(event) => setRfq({ ...rfq, quantity: event.target.value })}
                    placeholder="100"
                  />
                </label>
                <label>
                  Budget (Ar)
                  <input
                    value={rfq.budget}
                    onChange={(event) => setRfq({ ...rfq, budget: event.target.value })}
                    placeholder="5 000 000"
                  />
                </label>
              </div>
              <label>
                Ville de livraison
                <input
                  required
                  value={rfq.city}
                  onChange={(event) => setRfq({ ...rfq, city: event.target.value })}
                  placeholder="Antananarivo"
                />
              </label>
              <button className="mk-btn-dark mk-modal__submit" type="submit" disabled={rfqSubmitting}>
                {rfqSubmitting ? 'Envoi...' : 'Envoyer la demande'}
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
};

export default MarketplaceHome;
