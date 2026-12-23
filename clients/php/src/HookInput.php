<?php

declare(strict_types=1);

namespace Pressa;

/** A new subscription. Written by scripts/reference.ts. */
final readonly class HookInput
{
    public function __construct(
        /** @var string Address that begins with https://. */
        public string $url,
        /** @var string Name of the event. */
        public string $event,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function from(array $data): self
    {
        return new self(
            url: $data['url'],
            event: $data['event'],
        );
    }
}
