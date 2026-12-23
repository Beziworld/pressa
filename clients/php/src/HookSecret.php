<?php

declare(strict_types=1);

namespace Pressa;

/** A subscription that has just been made. Written by scripts/reference.ts. */
final readonly class HookSecret
{
    public function __construct(
        /** @var string Identifier. */
        public string $id,
        /** @var string Key of the signatures, shown once. */
        public string $secret,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            id: $data['id'],
            secret: $data['secret'],
        );
    }
}
