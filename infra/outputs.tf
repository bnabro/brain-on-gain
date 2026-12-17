output "site_url" {
  value = "https://${var.domain}"
}

output "name_servers" {
  description = "Set these as the domain's name servers at the registrar"
  value       = aws_route53_zone.site.name_servers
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
