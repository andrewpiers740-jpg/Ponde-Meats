import { SITE } from '@/src/config/site';

/** schema.org BreadcrumbList for a trail of [name, path] pairs (paths start with "/"). */
export function breadcrumbLd(trail: Array<[string, string]>) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map(([name, path], i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name,
      item: `https://${SITE.domain}${path === '/' ? '/' : path}`,
    })),
  };
}
