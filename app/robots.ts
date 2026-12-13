import { MetadataRoute } from 'next';
import { SITE } from '@/src/config/site';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/admin/', '/api/admin/', '/order/'],
      },
      {
        userAgent: ['GPTBot', 'ChatGPT-User', 'OAI-SearchBot', 'Google-Extended', 'ClaudeBot', 'Claude-User', 'Claude-SearchBot', 'PerplexityBot', 'Perplexity-User', 'Applebot', 'Amazonbot', 'CCBot', 'cohere-ai', 'MistralAI-User'],
        allow: ['/', '/llms.txt', '/.well-known/'],
        disallow: ['/admin/', '/order/'],
      },
    ],
    sitemap: `https://${SITE.domain}/sitemap.xml`,
  };
}
