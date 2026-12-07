<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

class LocaleDetectionTest extends TestCase
{
    use RefreshDatabase;

    public function test_auto_detects_chinese_for_china_hong_kong_taiwan_and_macau_ips(): void
    {
        foreach (['CN', 'HK', 'TW', 'MO'] as $country) {
            $this->withHeaders(['CF-IPCountry' => $country])
                ->get('/')
                ->assertOk()
                ->assertInertia(fn (Assert $page) => $page->where('detected_lang', 'zh'));
        }
    }

    public function test_auto_detects_indonesian_and_english_by_country_and_accept_language(): void
    {
        $this->withHeaders(['CF-IPCountry' => 'ID'])
            ->get('/')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page->where('detected_lang', 'id'));

        $this->withHeaders(['CF-IPCountry' => 'US'])
            ->get('/')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page->where('detected_lang', 'en'));

        $this->flushHeaders()
            ->withHeaders(['Accept-Language' => 'zh-CN,zh;q=0.9,en;q=0.8'])
            ->get('/')
            ->assertOk()
            ->assertInertia(fn (Assert $page) => $page->where('detected_lang', 'zh'));
    }
}
