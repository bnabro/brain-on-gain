# The API: API Gateway checks the sign-in token, then one Lambda function does the work,
# talking to the database through the RDS Data API. CloudFront serves it at /api on the
# site's own domain, so the browser never makes a cross-origin request.
#
# Terraform creates the function once. After that, the pipeline ships new code on every merge
# (after running any new migrations), so code changes don't need a Terraform apply.

# The database belongs to aws-platform-lab, which gives this app its own database and login.
# Found by name, so the two repositories share no state.
data "aws_rds_cluster" "database" {
  cluster_identifier = var.database_cluster
}

data "aws_secretsmanager_secret" "database" {
  name = "${var.platform_prefix}/brain-on-gain/database"
}

locals {
  database_name = data.aws_secretsmanager_secret.database.tags["Database"]
}

data "archive_file" "api" {
  type        = "zip"
  source_dir  = "${path.module}/../api"
  output_path = "${path.module}/.build/api.zip"
  excludes    = ["__pycache__"]
}

resource "aws_cloudwatch_log_group" "api" {
  name              = "/aws/lambda/brain-on-gain-api-${var.environment}"
  retention_in_days = 30
}

data "aws_iam_policy_document" "lambda_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

data "aws_iam_policy_document" "api" {
  statement {
    sid       = "WriteLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.api.arn}:*"]
  }

  statement {
    sid = "UseTheDatabase"
    actions = [
      "rds-data:ExecuteStatement",
      "rds-data:BeginTransaction",
      "rds-data:CommitTransaction",
      "rds-data:RollbackTransaction",
    ]
    resources = [data.aws_rds_cluster.database.arn]
  }

  statement {
    sid       = "ReadItsOwnLogin" # this app's login only, never the admin's
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [data.aws_secretsmanager_secret.database.arn]
  }
}

resource "aws_iam_role" "api" {
  name               = "brain-on-gain-api-${var.environment}"
  assume_role_policy = data.aws_iam_policy_document.lambda_trust.json
}

resource "aws_iam_role_policy" "api" {
  name   = "api"
  role   = aws_iam_role.api.id
  policy = data.aws_iam_policy_document.api.json
}

resource "aws_lambda_function" "api" {
  function_name = "brain-on-gain-api-${var.environment}"
  role          = aws_iam_role.api.arn
  runtime       = "python3.13"
  architectures = ["arm64"]
  handler       = "handler.main"
  memory_size   = 256
  timeout       = 29 # API Gateway gives up at 30 seconds

  filename         = data.archive_file.api.output_path
  source_code_hash = data.archive_file.api.output_base64sha256

  environment {
    variables = {
      CLUSTER_ARN = data.aws_rds_cluster.database.arn
      SECRET_ARN  = data.aws_secretsmanager_secret.database.arn
      DATABASE    = local.database_name
    }
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.api.name
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash] # the pipeline ships the code
  }
}

resource "aws_apigatewayv2_api" "api" {
  name          = "brain-on-gain-${var.environment}"
  protocol_type = "HTTP"
  description   = "Reached through CloudFront at https://${var.domain}/api"
}

resource "aws_apigatewayv2_authorizer" "signed_in" {
  api_id           = aws_apigatewayv2_api.api.id
  name             = "signed-in"
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]

  jwt_configuration {
    issuer   = "https://${aws_cognito_user_pool.people.endpoint}"
    audience = [aws_cognito_user_pool_client.site.id]
  }
}

resource "aws_apigatewayv2_integration" "api" {
  api_id                 = aws_apigatewayv2_api.api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.api.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "signed_in" {
  api_id             = aws_apigatewayv2_api.api.id
  route_key          = "ANY /api/{proxy+}"
  target             = "integrations/${aws_apigatewayv2_integration.api.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.signed_in.id
}

resource "aws_apigatewayv2_route" "health" {
  api_id    = aws_apigatewayv2_api.api.id
  route_key = "GET /api/health"
  target    = "integrations/${aws_apigatewayv2_integration.api.id}"
}

resource "aws_cloudwatch_log_group" "api_access" {
  name              = "/aws/apigateway/brain-on-gain-${var.environment}"
  retention_in_days = 30
}

resource "aws_apigatewayv2_stage" "api" {
  api_id      = aws_apigatewayv2_api.api.id
  name        = "$default"
  auto_deploy = true

  # A ceiling on cost and abuse: far above what the site needs.
  default_route_settings {
    throttling_burst_limit = 50
    throttling_rate_limit  = 20
  }

  access_log_settings {
    destination_arn = aws_cloudwatch_log_group.api_access.arn
    format = jsonencode({
      id     = "$context.requestId", time = "$context.requestTime", method = "$context.httpMethod", path = "$context.path",
      status = "$context.status", ms = "$context.responseLatency", error = "$context.authorizer.error"
    })
  }
}

resource "aws_lambda_permission" "api" {
  statement_id  = "api-gateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.api.execution_arn}/*/*"
}
