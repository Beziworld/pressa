<?php

declare(strict_types=1);

namespace Pressa;

/** An answer of the site other than a success. The code is the HTTP status, or 0 when the site did not answer. */
final class PressaException extends \RuntimeException
{
}
