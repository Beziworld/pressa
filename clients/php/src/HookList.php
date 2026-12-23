<?php

declare(strict_types=1);

namespace Pressa;

/** All subscriptions. Written by scripts/reference.ts. */
final readonly class HookList
{
    public function __construct(
        /** @var list<Hook> Subscriptions. */
        public array $items,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            items: array_map(Hook::from(...), $data['items']),
        );
    }
}
