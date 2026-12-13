import type { Metadata } from 'next';
import { CATEGORIES, SITE } from '@/src/config/site';
import { breadcrumbLd } from '@/lib/breadcrumbs';

export async function generateMetadata({ params }: { params: Promise<{ category: string }> }): Promise<Metadata> {
  const { category } = await params;
  const cat = CATEGORIES.find((c) => c.id === category);
  if (!cat) return { title: 'Category not found' };
  const desc = `Buy wholesale ${cat.name.toLowerCase()} in bulk from ${SITE.contact.suburb} SA. ${cat.tagline}. Cold-chain delivery, min order $${SITE.orderRules.minOrder}.`.slice(0, 158);
  return {
    title: `Wholesale ${cat.name} South Australia`,
    description: desc,
    alternates: { canonical: `/shop/${cat.id}` },
  };
}

export default async function CategoryLayout({ children, params }: { children: React.ReactNode; params: Promise<{ category: string }> }) {
  const { category } = await params;
  const cat = CATEGORIES.find((c) => c.id === category);
  const crumbs = cat && breadcrumbLd([['Home', '/'], ['Shop', '/shop'], [cat.name, `/shop/${cat.id}`]]);
  return (
    <>
      {crumbs && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(crumbs) }} />}
      {children}
    </>
  );
}
