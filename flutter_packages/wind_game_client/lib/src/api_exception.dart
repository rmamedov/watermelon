class WindGameApiException implements Exception {
  const WindGameApiException({
    required this.statusCode,
    required this.message,
    this.code = 'INTERNAL_ERROR',
    this.details,
  });

  final int statusCode;
  final String message;
  final String code;
  final Map<String, dynamic>? details;

  @override
  String toString() {
    return 'WindGameApiException(statusCode: $statusCode, code: $code, message: $message, details: $details)';
  }
}
