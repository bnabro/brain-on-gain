# Accounts. Cognito keeps everyone's email and password; the app's database only ever sees
# Cognito's permanent id for each person ("sub").

resource "aws_cognito_user_pool" "people" {
  name                = "brain-on-gain-${var.environment}"
  user_pool_tier      = "ESSENTIALS" # free for the first 10,000 people active each month
  deletion_protection = var.environment == "prod" ? "ACTIVE" : "INACTIVE"

  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  username_configuration {
    case_sensitive = false
  }

  password_policy {
    minimum_length                   = 10
    require_lowercase                = false
    require_uppercase                = false
    require_numbers                  = false
    require_symbols                  = false # length beats character rules (NIST 800-63B)
    temporary_password_validity_days = 3
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  # Cognito's own email sender allows about 50 messages a day: plenty for dev.
  # Production should send through SES from the site's own domain.
  email_configuration {
    email_sending_account = "COGNITO_DEFAULT"
  }
}

# The sign-in pages, hosted by Cognito at https://<prefix>.auth.<region>.amazoncognito.com
resource "aws_cognito_user_pool_domain" "people" {
  domain                = "brainongain-${var.environment}"
  user_pool_id          = aws_cognito_user_pool.people.id
  managed_login_version = 2
}

resource "aws_cognito_managed_login_branding" "people" {
  user_pool_id                = aws_cognito_user_pool.people.id
  client_id                   = aws_cognito_user_pool_client.site.id
  use_cognito_provided_values = true
}

locals {
  site_origins = concat(["https://${var.domain}"], var.local_origins)
}

# The website signs in with the authorization code flow and PKCE. It's a public client:
# code running in a browser can't keep a secret, so it doesn't get one.
resource "aws_cognito_user_pool_client" "site" {
  name         = "website"
  user_pool_id = aws_cognito_user_pool.people.id

  generate_secret                      = false
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email"]
  supported_identity_providers         = ["COGNITO"] # add "Google" here once it's set up
  callback_urls                        = [for o in local.site_origins : "${o}/signed-in.html"]
  logout_urls                          = [for o in local.site_origins : "${o}/"]

  explicit_auth_flows           = ["ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors = "ENABLED" # sign-in failures don't reveal who has an account
  enable_token_revocation       = true

  access_token_validity  = 60
  id_token_validity      = 60
  refresh_token_validity = 30

  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }
}
