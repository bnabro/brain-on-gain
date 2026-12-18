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

output "API_FUNCTION" {
  value = aws_lambda_function.api.function_name
}

output "COGNITO_DOMAIN" {
  description = "Where the sign-in pages are"
  value       = "${aws_cognito_user_pool_domain.people.domain}.auth.${data.aws_region.current.region}.amazoncognito.com"
}

output "COGNITO_CLIENT_ID" {
  value = aws_cognito_user_pool_client.site.id
}

output "DATABASE_CLUSTER_ARN" {
  value = data.aws_rds_cluster.database.arn
}

output "DATABASE_SECRET_ARN" {
  value = data.aws_secretsmanager_secret.database.arn
}

output "DATABASE_NAME" {
  value = local.database_name
}
