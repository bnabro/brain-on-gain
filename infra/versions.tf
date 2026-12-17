terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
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
