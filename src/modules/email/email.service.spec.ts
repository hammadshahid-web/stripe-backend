import { escapeHtml, purchaseReceiptTemplate } from './email.service.js';

describe('purchaseReceiptTemplate', () => {
  it('escapes all dynamic HTML values', () => {
    expect(escapeHtml(`<x a="b">&'`)).toBe(
      '&lt;x a=&quot;b&quot;&gt;&amp;&#39;',
    );
    const template = purchaseReceiptTemplate({
      productTitle: '<script>alert(1)</script>',
      amount: '$10.00',
      orderId: 'cs_<bad>',
      downloadUrl: 'https://example.test/download/a?x="<script>',
      expiresAt: 'tomorrow <soon>',
      maxDownloads: 5,
    });
    expect(template.html).not.toContain('<script>');
    expect(template.html).toContain('&lt;script&gt;');
    expect(template.text).toContain('<script>alert(1)</script>');
  });
});
