<?php

declare(strict_types=1);

namespace Pressa;

/** Links of a place in the theme. Written by scripts/reference.ts. */
final readonly class LinkList
{
    public function __construct(
        /** @var list<Link> Links. */
        public array $items,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            items: array_map(Link::from(...), $data['items']),
        );
    }
}
