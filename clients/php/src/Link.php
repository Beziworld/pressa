<?php

declare(strict_types=1);

namespace Pressa;

/** A finished link of a menu. Written by scripts/reference.ts. */
final readonly class Link
{
    public function __construct(
        /** @var string Text. */
        public string $label,
        /** @var string Address. */
        public string $url,
        /** @var bool Whether it opens in a new tab. */
        public bool $blank,
        /** @var string A sentence under the text. */
        public string $text,
        /** @var list<Link> Links below. */
        public array $children,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            label: $data['label'],
            url: $data['url'],
            blank: $data['blank'],
            text: $data['text'],
            children: array_map(Link::from(...), $data['children']),
        );
    }
}
