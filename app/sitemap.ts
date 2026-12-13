import { MetadataRoute } from 'next';
import { SITE, PRODUCTS, CATEGORIES } from '@/src/config/site';
import { BLOG_POSTS } from '@/src/config/blog';

// Date the site content was last changed (update when pages or products change).
const SITE_UPDATED = new Date('2026-12-13');

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = `https://${SITE.domain}`;

  const staticRoutes = [
    '',
    '/shop',
    '/wholesale',
    '/about',
    '/contact',
    '/blog',
    '/shipping-policy',
    '/terms',
    '/warranty',
    '/disclaimer',
    '/refund-policy',
  ].map((route) => ({
    url: `${baseUrl}${route || '/'}`,
    lastModified: SITE_UPDATED,
    changeFrequency: 'weekly' as const,
    priority: route === '' ? 1.0 : 0.8,
  }));

  const categoryRoutes = CATEGORIES.map((cat) => ({
    url: `${baseUrl}/shop/${cat.id}`,
    lastModified: SITE_UPDATED,
    changeFrequency: 'weekly' as const,
    priority: 0.9,
  }));

  const productRoutes = PRODUCTS.map((prod) => ({
    url: `${baseUrl}/shop/${prod.category}/${prod.slug}`,
    lastModified: SITE_UPDATED,
    changeFrequency: 'daily' as const,
    priority: 0.85,
  }));

  const blogRoutes = BLOG_POSTS.map((post) => ({
    url: `${baseUrl}/blog/${post.slug}`,
    lastModified: (() => { const d = new Date('1 ' + post.date); return isNaN(d.getTime()) ? SITE_UPDATED : d; })(),
    changeFrequency: 'monthly' as const,
    priority: 0.7,
  }));

  return [...staticRoutes, ...categoryRoutes, ...productRoutes, ...blogRoutes];
}
