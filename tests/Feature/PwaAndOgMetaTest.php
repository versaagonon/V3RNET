<?php

namespace Tests\Feature;

use Tests\TestCase;

class PwaAndOgMetaTest extends TestCase
{
    public function test_landing_page_renders_dynamic_domain_landscape_og_thumbnail_and_pwa_tags(): void
    {
        $response = $this->withHeaders([
            'X-Forwarded-Proto' => 'https',
        ])->get('http://www.v3rs.asia/');

        $response->assertStatus(200);

        $html = $response->getContent() ?: '';

        $this->assertStringContainsString('<meta property="og:image" content="https://www.v3rs.asia/images/og-thumbnail.jpg">', $html);
        $this->assertStringContainsString('<meta property="og:image:width" content="1200">', $html);
        $this->assertStringContainsString('<meta property="og:image:height" content="630">', $html);
        $this->assertStringContainsString('<meta name="twitter:card" content="summary_large_image">', $html);
        $this->assertStringContainsString('<meta name="twitter:image" content="https://www.v3rs.asia/images/og-thumbnail.jpg">', $html);
        $this->assertStringContainsString('<link rel="manifest" href="/manifest.json">', $html);
        $this->assertFileExists(public_path('images/og-thumbnail.jpg'));
        $this->assertFileExists(public_path('images/og-thumbnail.png'));
    }
}
