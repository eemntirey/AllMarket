import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'react-toastify';
import { publicCatalogueService } from '../services/api';
import { useCart } from '../contexts/CartContext';
import {
  BUYER_HIGHLIGHTS,
  CATEGORIES,
  MOCK_PRODUCTS,
  POPULAR_TAGS,
  PROMO_BANNERS,
  TRUST_ITEMS,
  formatAr,
  normalizeMarketplaceProduct,
} from '../data/marketplaceMock';
import './MarketplaceHome.css';

const FEATURES = [
  ['ti-package', 'Gestion des stocks', 'Suivez vos articles, seuils et réapprovisionnements depuis un seul espace.'],
  ['ti-receipt', 'Facturation rapide', 'Préparez vos devis, factures et bons de commande sans ressaisie.'],
  ['ti-users', 'Gestion clientèle', 'Centralisez les contacts et l’historique de vos clients professionnels.'],
  ['ti-chart-bar', 'Tableau de bord', 'Pilotez les ventes, marges et niveaux de stock en temps réel.'],
  ['ti-truck-delivery', 'Livraison & suivi', 'Organisez les expéditions et gardez un œil sur les commandes.'],
  ['ti-device-mobile', 'Multi-plateforme', 'Travaillez au bureau ou en déplacement sur ordinateur et mobile.'],
];

const STEPS = [
  ['Créez votre profil', 'Inscrivez-vous en tant qu’acheteur ou entreprise fournisseur.'],
  ['Publiez ou trouvez', 'Parcourez les offres de gros ou publiez une demande de devis.'],
  ['Gérez votre activité', 'Suivez les commandes et pilotez votre entreprise avec ERP Pro.'],
];

const PROFILES = [
  { title: 'Acheteur professionnel', description: 'Découvrez les fournisseurs, comparez les prix et demandez des devis.', to: '/register/simple', label: 'Inscription client', icon: 'ti-user' },
  { title: 'Entreprise & grossiste', description: 'Présentez vos produits et gérez ventes, stocks, factures et livraisons.', to: '/register/company', label: 'Inscription entreprise', icon: 'ti-building-store', featured: true },
];

const TESTIMONIALS = [
  { name: 'Rakoto Jean', role: 'Grossiste riz, Antsirabe', text: 'Depuis que notre catalogue est sur la marketplace, nous recevons des demandes de tout le pays.' },
  { name: 'Rasoa Hélène', role: 'Atelier textile, Antananarivo', text: 'Les prix par palier et le MOQ nous ont permis de décrocher de nouvelles commandes.' },
  { name: 'Andry Rabe', role: 'Distributeur BTP, Toamasina', text: 'Je compare les fournisseurs et commande les matériaux nécessaires aux chantiers.' },
];

const categoryIdFor = (value) => {
  const normalized = String(value || '').trim().toLocaleLowerCase('fr');
  if (!normalized) return '';
  return CATEGORIES.find((item) => {
    const label = item.label.toLocaleLowerCase('fr');
    return item.id === normalized || label.includes(normalized) || normalized.includes(label);
  })?.id || normalized;
};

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
      if (active) {
        setProducts(MOCK_PRODUCTS);
        toast.info('Affichage du catalogue de démonstration : le catalogue en ligne est temporairement indisponible.');
      }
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
    if (sort === 'price-asc') return filtered.sort((a, b) => lowestPrice(a) - lowestPrice(b));
    if (sort === 'price-desc') return filtered.sort((a, b) => lowestPrice(b) - lowestPrice(a));
    if (sort === 'moq') return filtered.sort((a, b) => Number(a.moq) - Number(b.moq));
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
          ? `Demande de devis envoyée (${reference}). Les fournisseurs vous répondront sous 4 h.`
          : 'Demande de devis envoyée avec succès.'
      );
      setRfqOpen(false);
      setRfq({ product: '', quantity: '', budget: '', city: '' });
    } catch (error) {
      const message = error.response?.data?.error || 'Impossible d’envoyer votre demande pour le moment.';
      toast.error(message);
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
    <div className="marketplace">
      <header className="market-header">
        <div className="market-header__main market-container">
          <Link to="/" className="market-brand" aria-label="ERP Pro, accueil">
            <span className="market-brand__mark">EP</span>
            <span className="market-brand__text"><strong>ERP Pro</strong><small>Marketplace B2B</small></span>
          </Link>

          <form className="market-search" onSubmit={(event) => { event.preventDefault(); document.getElementById('market-products')?.scrollIntoView({ behavior: 'smooth' }); }}>
            <label className="sr-only" htmlFor="market-search-type">Rechercher parmi</label>
            <select id="market-search-type" value={searchType} onChange={(event) => setSearchType(event.target.value)}>
              <option value="products">Produits</option>
              <option value="suppliers">Fournisseurs</option>
            </select>
            <label className="sr-only" htmlFor="market-search-input">Recherche</label>
            <input id="market-search-input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Que recherchez-vous en gros ?" />
            <button type="submit" aria-label="Rechercher"><i className="ti ti-search" aria-hidden="true" /> Rechercher</button>
          </form>

          <div className="market-header__actions">
            <button type="button" className="market-header__action market-header__rfq" onClick={() => setRfqOpen(true)}>
              <i className="ti ti-file-plus" aria-hidden="true" /><span>Demande de devis</span>
            </button>
            <Link to="/register/company" className="market-header__action market-header__supplier">
              <i className="ti ti-building-store" aria-hidden="true" /><span>Devenir fournisseur</span>
            </Link>
            <Link to="/cart" className="market-header__action market-header__cart">
              <i className="ti ti-shopping-cart" aria-hidden="true" /><span>Panier / Commandes</span>
              {totalItems > 0 && <b>{totalItems}</b>}
            </Link>
            <Link to="/login" className="market-header__login">Connexion</Link>
            <Link to="/register" className="market-header__register">S’inscrire</Link>
          </div>
        </div>
        <nav className="market-nav" aria-label="Navigation principale">
          <div className="market-container market-nav__inner">
            <a href="#market-categories"><i className="ti ti-category" aria-hidden="true" /> Toutes les catégories</a>
            <a href="#market-products">Grossistes vérifiés</a>
            <a href="#market-products">Prêt à expédier</a>
            <a href="#market-products">Offres en gros</a>
            <span>La place de marché des professionnels malgaches</span>
          </div>
        </nav>
      </header>

      <main>
        <section className="market-hero">
          <div className="market-container market-hero__inner">
            <div className="market-hero__content">
              <span className="market-eyebrow"><i className="ti ti-world" aria-hidden="true" /> Votre sourcing professionnel à Madagascar</span>
              <h1>Approvisionnez votre activité.<br /><span>En direct des grossistes.</span></h1>
              <p>Trouvez des fabricants et fournisseurs vérifiés, comparez les prix de gros et achetez en toute confiance.</p>
              <div className="market-hero__searches">
                <strong>Recherches populaires :</strong>
                {POPULAR_TAGS.map((label) => (
                  <button type="button" key={label} onClick={() => {
                    const match = CATEGORIES.find((item) => item.label.toLocaleLowerCase('fr').includes(label.toLocaleLowerCase('fr')) || label.toLocaleLowerCase('fr').includes(item.label.toLocaleLowerCase('fr')));
                    setCategory(match?.id || '');
                    document.getElementById('market-products')?.scrollIntoView({ behavior: 'smooth' });
                  }}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="market-hero__visual" aria-hidden="true">
              <div className="market-hero__visual-card">
                <i className="ti ti-building-warehouse" />
                <span>Le commerce de gros<br />malgache, connecté.</span>
                <small>Fournisseurs • Acheteurs • Entreprises</small>
              </div>
              <div className="market-hero__visual-stamp"><i className="ti ti-rosette-discount-check" /> 100% pro</div>
            </div>
          </div>
        </section>

        <section className="market-trust" aria-label="Garanties de la marketplace">
          <div className="market-container market-trust__items">
            {TRUST_ITEMS.map((item) => (
              <div key={item.title}><i className={item.icon} /><span><strong>{item.title}</strong><small>{item.desc}</small></span></div>
            ))}
          </div>
        </section>

        <section className="market-discovery market-container">
          <aside className="market-categories" id="market-categories">
            <div className="market-discovery__heading"><i className="ti ti-category" /><h2>Toutes les catégories</h2></div>
            <div className="market-categories__list">
              {CATEGORIES.map((item) => (
                <div className={`market-category${category === item.id ? ' is-active' : ''}`} key={item.id}>
                  <button type="button" onClick={() => setCategory(category === item.id ? '' : item.id)} aria-expanded={category === item.id}>
                    <i className={item.icon} aria-hidden="true" /><span>{item.label}</span><i className="ti ti-chevron-right market-category__arrow" aria-hidden="true" />
                  </button>
                  <div className="market-category__subcategories">
                    {item.subcategories.map((sub) => <button type="button" key={sub.label} onClick={() => { setCategory(item.id); setQuery(sub.label.split(' ')[0]); }}>{sub.label}</button>)}
                  </div>
                </div>
              ))}
            </div>
          </aside>

          <section className="market-promo" aria-label="Offres et arrivages">
            <div
              className="market-promo__image"
              style={{
                backgroundImage: activePromotion.image
                  ? `linear-gradient(105deg, rgba(15, 23, 42, 0.88) 0%, rgba(15, 23, 42, 0.62) 52%, rgba(180, 83, 9, 0.28) 100%), url(${activePromotion.image})`
                  : `linear-gradient(110deg, ${activePromotion.from}, ${activePromotion.to})`,
              }}
            />
            <i className={`market-promo__illustration ${activePromotion.icon}`} aria-hidden="true" />
            <div className="market-promo__content">
              <span>{activePromotion.eyebrow}</span>
              <h2>{activePromotion.title}</h2>
              <p>{activePromotion.subtitle}</p>
              <button type="button" onClick={() => { setCategory(activePromotion.category || ''); document.getElementById('market-products')?.scrollIntoView({ behavior: 'smooth' }); }}>
                {activePromotion.cta} <i className="ti ti-arrow-right" aria-hidden="true" />
              </button>
            </div>
            <div className="market-promo__controls" aria-label="Choisir une offre">
              {PROMO_BANNERS.map((item, index) => (
                <button type="button" key={item.id} className={index === promotionIndex ? 'is-active' : ''} onClick={() => setPromotionIndex(index)} aria-label={`Offre ${index + 1}`} />
              ))}
              <button type="button" className="market-promo__next" onClick={() => setPromotionIndex((promotionIndex + 1) % PROMO_BANNERS.length)} aria-label="Offre suivante"><i className="ti ti-chevron-right" /></button>
            </div>
            <div className="market-promo__tag"><i className="ti ti-trending-up" /> Sélection grossistes</div>
          </section>

          <aside className="market-buyer-card">
            <div className="market-buyer-card__icon"><i className="ti ti-clipboard-list" /></div>
            <span className="market-eyebrow">Vous achetez en gros ?</span>
            <h2>Décrivez votre besoin. Recevez des offres.</h2>
            <p>Publiez gratuitement une demande de prix et laissez les fournisseurs vous répondre.</p>
            <div className="market-buyer-card__highlights">
              {BUYER_HIGHLIGHTS.map((item) => <span key={item.label}><i className={`ti ${item.icon}`} /><strong>{item.value}</strong> {item.label}</span>)}
            </div>
            <button type="button" onClick={() => setRfqOpen(true)}>Publier une demande de devis (RFQ) <i className="ti ti-arrow-right" /></button>
            <small>Simple, rapide et sans engagement.</small>
          </aside>
        </section>

        <section className="market-catalogue market-container" id="market-products">
          <div className="market-section-heading">
            <div><span className="market-eyebrow">Sourcing B2B · Madagascar</span><h2>Nos produits disponibles</h2><p>Comparez les offres de gros et contactez directement les fournisseurs.</p></div>
            <Link to="/catalogue">Voir tout le catalogue <i className="ti ti-arrow-right" /></Link>
          </div>
          <div className="market-filters">
            <label><span>Catégorie</span><select value={category} onChange={(event) => setCategory(event.target.value)}><option value="">Toutes les catégories</option>{CATEGORIES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
            <label className="market-filters__search"><span>Recherche</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={searchType === 'suppliers' ? 'Nom ou ville du fournisseur' : 'Produit recherché'} /></label>
            <label><span>Trier par</span><select value={sort} onChange={(event) => setSort(event.target.value)}><option value="featured">Recommandés</option><option value="moq">MOQ le plus bas</option><option value="price-asc">Prix croissant</option><option value="price-desc">Prix décroissant</option></select></label>
            {category && <button className="market-filters__clear" type="button" onClick={() => { setCategory(''); setQuery(''); }}>Effacer les filtres</button>}
          </div>

          <div className="market-results-meta"><span><strong>{visibleProducts.length}</strong> offre{visibleProducts.length > 1 ? 's' : ''} professionnelle{visibleProducts.length > 1 ? 's' : ''}</span><span><i className="ti ti-rosette-discount-check" /> Fournisseurs vérifiés</span></div>

          {visibleProducts.length ? (
            <div className="market-product-grid">
              {visibleProducts.map((product) => {
                const name = product.nom || product.name || 'Produit professionnel';
                const tiers = product.paliers || [];
                const categoryLabel = CATEGORIES.find((item) => item.id === categoryIdFor(product.categorie_nom || product.categorie))?.label || product.categorie_nom || product.categorie;
                const status = product.badge === 'ready' ? 'Prêt à expédier' : product.badge === 'order' ? 'Sur commande' : product.badge || 'Sur commande';
                return (
                  <article className="market-product-card" key={product.id}>
                    <div className="market-product-card__image">
                      {product.image_url ? <img src={product.image_url} alt={name} loading="lazy" /> : <span className="market-product-card__placeholder"><i className="ti ti-package" /></span>}
                      <span className={`market-product-card__status${status === 'Prêt à expédier' ? ' is-ready' : ''}`}>{status}</span>
                    </div>
                    <div className="market-product-card__body">
                      <span className="market-product-card__category">{categoryLabel}</span>
                      <h3 className="market-product-card__name">{name}</h3>
                      <div className="market-product-card__price">{formatAr(tiers[0]?.prix)} <small>/ {product.unite || 'unité'}</small></div>
                      {tiers.length > 1 && <p className="market-product-card__tier"><i className="ti ti-trending-down" /> Dès {tiers[1].min} {product.unite || 'unités'} : {formatAr(tiers[1].prix)}</p>}
                      <div className="market-product-card__moq">Min. {Number(product.moq) || 1} {product.unite || 'unités'}</div>
                      <div className="market-product-card__supplier">
                        <span className="market-product-card__supplier-icon"><i className="ti ti-building-store" /></span>
                        <span><strong>{product.fournisseur?.nom || 'Fournisseur'}</strong><small><i className="ti ti-map-pin" /> {product.fournisseur?.ville || 'Madagascar'}</small></span>
                        {product.fournisseur?.verified && <i className="ti ti-rosette-discount-check market-product-card__verified" title="Grossiste vérifié" aria-label="Grossiste vérifié" />}
                      </div>
                      <div className="market-product-card__actions">
                        <button type="button" onClick={() => addToCart(product)}>Commander</button>
                        <Link to="/contact">Contacter le fournisseur</Link>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="market-no-results"><i className="ti ti-search-off" /><h3>Aucune offre pour cette recherche</h3><p>Essayez un autre mot-clé ou élargissez vos filtres.</p><button type="button" onClick={() => { setCategory(''); setQuery(''); }}>Réinitialiser</button></div>
          )}
        </section>

        <section className="market-vendor-promo">
          <div className="market-container market-vendor-promo__inner">
            <div><span className="market-eyebrow">Vendez et gérez votre activité</span><h2>Votre marketplace, avec la suite ERP pour piloter votre entreprise.</h2><p>Publiez vos offres et gérez vos stocks, devis, factures et commandes depuis un même espace.</p></div>
            <Link to="/register/company">Devenir fournisseur <i className="ti ti-arrow-right" /></Link>
          </div>
        </section>

        <section className="market-features market-container" id="fonctionnalites">
          <div className="market-section-heading market-section-heading--center"><div><span className="market-eyebrow">La solution ERP Pro</span><h2>Tout pour développer votre activité</h2><p>Une suite logicielle conçue pour les grossistes et PME malgaches.</p></div></div>
          <div className="market-features__grid">
            {FEATURES.map(([icon, title, description]) => <article key={title}><span><i className={`ti ${icon}`} /></span><h3>{title}</h3><p>{description}</p></article>)}
          </div>
        </section>

        <section className="market-how">
          <div className="market-container">
            <div className="market-section-heading market-section-heading--center"><div><span className="market-eyebrow">Comment ça marche</span><h2>Du premier contact à la commande</h2><p>Un parcours simple pour acheteurs et fournisseurs.</p></div></div>
            <div className="market-how__steps">{STEPS.map(([title, description], index) => <article key={title}><b>{String(index + 1).padStart(2, '0')}</b><h3>{title}</h3><p>{description}</p></article>)}</div>
          </div>
        </section>

        <section className="market-profiles market-container">
          <div className="market-section-heading market-section-heading--center"><div><span className="market-eyebrow">Rejoignez la marketplace</span><h2>Choisissez votre profil</h2><p>Un espace adapté à chaque acteur du commerce professionnel.</p></div></div>
          <div className="market-profiles__cards">
            {PROFILES.map((profile) => <article className={profile.featured ? 'is-featured' : ''} key={profile.to}><span><i className={`ti ${profile.icon}`} /></span><h3>{profile.title}</h3><p>{profile.description}</p><Link to={profile.to}>{profile.label} <i className="ti ti-arrow-right" /></Link></article>)}
          </div>
        </section>

        <section className="market-testimonials">
          <div className="market-container">
            <div className="market-section-heading market-section-heading--center"><div><span className="market-eyebrow">Témoignages</span><h2>Ils nous font confiance</h2></div></div>
            <div className="market-testimonials__grid">{TESTIMONIALS.map((item) => <blockquote key={item.name}><p>« {item.text} »</p><footer><strong>{item.name}</strong><span>{item.role}</span></footer></blockquote>)}</div>
          </div>
        </section>
      </main>

      <footer className="market-footer">
        <div className="market-container">
          <div className="market-footer__top">
            <div className="market-footer__about"><Link to="/" className="market-brand"><span className="market-brand__mark">EP</span><span className="market-brand__text"><strong>ERP Pro</strong><small>Marketplace B2B</small></span></Link><p>La place de marché B2B et la solution de gestion des entreprises à Madagascar.</p></div>
            <div><h3>Acheteurs</h3><Link to="/catalogue">Catalogue</Link><button type="button" onClick={() => setRfqOpen(true)}>Demande de devis</button><Link to="/register/simple">Inscription client</Link></div>
            <div><h3>Fournisseurs</h3><Link to="/register/company">Devenir fournisseur</Link><Link to="/register/company">Inscription entreprise</Link><Link to="/login">Connexion</Link></div>
            <div><h3>Solution ERP</h3><a href="#fonctionnalites">Fonctionnalités ERP</a><Link to="/documentation">Documentation</Link><Link to="/contact">Contactez-nous</Link></div>
            <div><h3>Aide & informations</h3><a href="mailto:support@mihaja.mg">Support technique</a><Link to="/contact">Contactez-nous</Link><a href="/#">Mentions légales</a></div>
          </div>
          <div className="market-footer__bottom"><span>© {new Date().getFullYear()} ERP Pro — MIHAJA. Tous droits réservés.</span><span><i className="ti ti-map-pin" /> Antananarivo, Madagascar</span></div>
        </div>
      </footer>

      {rfqOpen && (
        <div className="market-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setRfqOpen(false); }}>
          <section className="market-rfq-modal" role="dialog" aria-modal="true" aria-labelledby="market-rfq-title">
            <button type="button" className="market-rfq-modal__close" aria-label="Fermer" onClick={() => setRfqOpen(false)}><i className="ti ti-x" /></button>
            <span className="market-eyebrow">Demande de devis (RFQ)</span>
            <h2 id="market-rfq-title">Quel est votre besoin ?</h2>
            <p>Partagez les détails de votre recherche avec les fournisseurs.</p>
            <form onSubmit={submitRfq}>
              <label>Produit recherché<input required value={rfq.product} onChange={(event) => setRfq({ ...rfq, product: event.target.value })} placeholder="Ex. panneaux solaires 450 W" /></label>
              <div className="market-rfq-modal__row">
                <label>Quantité<input required type="number" min="1" value={rfq.quantity} onChange={(event) => setRfq({ ...rfq, quantity: event.target.value })} placeholder="Ex. 100" /></label>
                <label>Budget estimé<input value={rfq.budget} onChange={(event) => setRfq({ ...rfq, budget: event.target.value })} placeholder="Ex. 5 000 000 Ar" /></label>
              </div>
              <label>Ville de livraison<input required value={rfq.city} onChange={(event) => setRfq({ ...rfq, city: event.target.value })} placeholder="Ex. Antananarivo" /></label>
              <button className="market-rfq-modal__submit" type="submit" disabled={rfqSubmitting}>
                {rfqSubmitting ? 'Envoi en cours...' : 'Envoyer ma demande'} <i className="ti ti-arrow-right" />
              </button>
              <small>Sans engagement — un fournisseur vérifié vous répond rapidement.</small>
            </form>
          </section>
        </div>
      )}
    </div>
  );
};

export default MarketplaceHome;
