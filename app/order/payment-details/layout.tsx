import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Your Payment Details',
  description: 'Private order page for Ponde Meats customers.',
  robots: { index: false, follow: false },
  alternates: { canonical: null },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
