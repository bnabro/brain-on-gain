terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.7"
    }
  }

  # Same state bucket as aws-platform-lab, but a separate key, so destroying
  # the lab never touches this site.
  backend "s3" {
    bucket       = "aws-platform-lab-tfstate-5ba53986"
    key          = "brain-on-gain/terraform.tfstate"
    region       = "us-east-2"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = "us-east-2"

  default_tags {
    tags = {
      Project   = "brain-on-gain"
      ManagedBy = "terraform"
    }
  }
}

# CloudFront only accepts certificates from us-east-1.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"

  default_tags {
    tags = {
      Project   = "brain-on-gain"
      ManagedBy = "terraform"
    }
  }
}
