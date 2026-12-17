output "site_url" {
  value = "https://${aws_cloudfront_distribution.site.domain_name}"
}

output "AWS_ROLE_ARN" {
  value = aws_iam_role.deploy.arn
}

output "SITE_BUCKET" {
  value = aws_s3_bucket.site.id
}

output "DISTRIBUTION_ID" {
  value = aws_cloudfront_distribution.site.id
}
